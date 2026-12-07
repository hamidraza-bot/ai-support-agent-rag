-- ============================================================================
-- Migration 004: hybrid_search (vector + keyword, Reciprocal Rank Fusion),
-- vector-only fallback, and the GDPR delete-customer-data function
--
-- RRF: score = sum over both rankings of 1 / (k + rank), k = 60 by default.
-- Vector candidates must pass p_min_similarity (cosine similarity) to enter
-- the fusion; keyword candidates enter on a full-text match. The caller
-- (Workflow B) reranks the returned top 20 down to the best 5 and applies
-- its own final relevance threshold from client-config.json.
-- ============================================================================

create or replace function public.hybrid_search(
  p_client_id       uuid,
  p_query_text      text,
  p_query_embedding vector(1536),
  p_match_count     integer default 20,
  p_language        text default null,
  p_tags            text[] default null,
  p_min_similarity  double precision default 0.0,
  p_rrf_k           integer default 60,
  p_candidate_pool  integer default 50
)
returns table (
  chunk_id      uuid,
  document_id   uuid,
  content       text,
  title         text,
  url           text,
  section_path  text,
  language      text,
  tags          text[],
  metadata      jsonb,
  vector_score  double precision,
  keyword_score double precision,
  rrf_score     double precision
)
language sql
stable
as $$
  with filtered as (
    select c.id, c.document_id, c.content, c.embedding, c.metadata,
           c.section_path, c.language, c.tags, c.content_tsv,
           d.title, d.url
    from public.chunks c
    join public.documents d on d.id = c.document_id
    where c.client_id = p_client_id
      and d.client_id = p_client_id
      and d.is_active = true
      and (p_language is null or c.language = p_language)
      and (p_tags is null or c.tags && p_tags)
  ),
  vector_ranked as (
    select f.id,
           (1 - (f.embedding <=> p_query_embedding))::double precision as similarity,
           row_number() over (order by f.embedding <=> p_query_embedding) as rnk
    from filtered f
    where (1 - (f.embedding <=> p_query_embedding)) >= p_min_similarity
    order by f.embedding <=> p_query_embedding
    limit p_candidate_pool
  ),
  keyword_ranked as (
    select f.id,
           ts_rank_cd(f.content_tsv, websearch_to_tsquery('simple', p_query_text))::double precision as kw_score,
           row_number() over (
             order by ts_rank_cd(f.content_tsv, websearch_to_tsquery('simple', p_query_text)) desc
           ) as rnk
    from filtered f
    where p_query_text is not null
      and length(trim(p_query_text)) > 0
      and f.content_tsv @@ websearch_to_tsquery('simple', p_query_text)
    order by kw_score desc
    limit p_candidate_pool
  ),
  fused as (
    select
      coalesce(v.id, k.id) as id,
      v.similarity as vector_score,
      k.kw_score as keyword_score,
      (coalesce(1.0 / (p_rrf_k + v.rnk), 0) + coalesce(1.0 / (p_rrf_k + k.rnk), 0))::double precision as rrf
    from vector_ranked v
    full outer join keyword_ranked k on k.id = v.id
  )
  select
    f.id as chunk_id,
    fl.document_id,
    fl.content,
    fl.title,
    fl.url,
    fl.section_path,
    fl.language,
    fl.tags,
    fl.metadata,
    f.vector_score,
    f.keyword_score,
    f.rrf as rrf_score
  from fused f
  join filtered fl on fl.id = f.id
  order by f.rrf desc
  limit greatest(p_match_count, 1);
$$;

comment on function public.hybrid_search is
  'Hybrid vector + full-text retrieval with Reciprocal Rank Fusion. p_client_id has no default on purpose: a missing tenant filter must fail loudly, never leak across clients.';

-- ----------------------------------------------------------------------------
-- Vector-only fallback (used if full-text search is disabled for a client,
-- or for debugging retrieval quality against the hybrid path).
-- ----------------------------------------------------------------------------
create or replace function public.vector_search(
  p_client_id       uuid,
  p_query_embedding vector(1536),
  p_match_count     integer default 20,
  p_language        text default null,
  p_tags            text[] default null,
  p_min_similarity  double precision default 0.0
)
returns table (
  chunk_id     uuid,
  document_id  uuid,
  content      text,
  title        text,
  url          text,
  section_path text,
  metadata     jsonb,
  vector_score double precision
)
language sql
stable
as $$
  select
    c.id,
    c.document_id,
    c.content,
    d.title,
    d.url,
    c.section_path,
    c.metadata,
    (1 - (c.embedding <=> p_query_embedding))::double precision
  from public.chunks c
  join public.documents d on d.id = c.document_id
  where c.client_id = p_client_id
    and d.client_id = p_client_id
    and d.is_active = true
    and (p_language is null or c.language = p_language)
    and (p_tags is null or c.tags && p_tags)
    and (1 - (c.embedding <=> p_query_embedding)) >= p_min_similarity
  order by c.embedding <=> p_query_embedding
  limit greatest(p_match_count, 1);
$$;

-- ----------------------------------------------------------------------------
-- GDPR / CCPA right-to-delete: removes every conversation, message, ticket,
-- feedback row and customer record for one email within one tenant, then
-- writes a PII-free audit tombstone. Knowledge-base content is unaffected.
-- Returns the counts deleted so the calling workflow can confirm to the
-- requester. Cascades handle messages/escalations/feedback via
-- conversations; tickets cascade via conversations as well.
-- ----------------------------------------------------------------------------
create or replace function public.delete_customer_data(
  p_client_id uuid,
  p_customer_email text
)
returns table (
  conversations_deleted integer,
  customers_deleted integer
)
language plpgsql
as $$
declare
  v_conversations integer;
  v_customers integer;
begin
  if p_customer_email is null or length(trim(p_customer_email)) = 0 then
    raise exception 'delete_customer_data requires a non-empty email';
  end if;

  delete from public.conversations
  where client_id = p_client_id
    and lower(customer_email) = lower(trim(p_customer_email));
  get diagnostics v_conversations = row_count;

  delete from public.customers
  where client_id = p_client_id
    and lower(email) = lower(trim(p_customer_email));
  get diagnostics v_customers = row_count;

  insert into public.audit_log (client_id, event_type, decision_path)
  values (
    p_client_id,
    'customer_data_deleted',
    jsonb_build_object(
      'conversations_deleted', v_conversations,
      'customers_deleted', v_customers,
      'requested_at', now()
    )
  );

  return query select v_conversations, v_customers;
end;
$$;

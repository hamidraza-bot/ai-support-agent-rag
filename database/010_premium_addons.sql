-- =====================================================================
-- 010_premium_addons.sql
-- AI Customer Support Agent (RAG) — premium add-on database layer
-- Target: Supabase Postgres 15+ with pgvector (migrations 001-009 applied)
--
-- Adds:
--   1. Semantic answer cache: answer_cache table +
--      find_cached_answer / store_cached_answer / invalidate_answer_cache
--   2. Embedding-based knowledge-gap clustering support:
--      unanswered_questions.question_embedding + gap_cluster_candidates()
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. Semantic answer cache
--    Caches grounded answers for near-duplicate questions. A cache hit
--    skips retrieval + generation + groundedness, cutting both cost and
--    latency. Entries are invalidated whenever knowledge changes.
-- ---------------------------------------------------------------------
create table if not exists public.answer_cache (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.clients(id) on delete cascade,
  question_text     text not null,
  question_embedding vector(1536) not null,
  language          text not null default 'en',
  answer            text not null,
  citations         jsonb not null default '[]'::jsonb,
  source_chunk_ids  uuid[] not null default '{}',
  knowledge_version bigint not null default 0,  -- max documents.version at store time
  hit_count         integer not null default 0,
  created_at        timestamptz not null default now(),
  last_hit_at       timestamptz,
  expires_at        timestamptz not null default (now() + interval '7 days')
);

create index if not exists idx_answer_cache_embedding
  on public.answer_cache using hnsw (question_embedding vector_cosine_ops);
create index if not exists idx_answer_cache_client_expiry
  on public.answer_cache (client_id, expires_at);

alter table public.answer_cache enable row level security;

drop policy if exists answer_cache_tenant_read on public.answer_cache;
create policy answer_cache_tenant_read on public.answer_cache
  for select to authenticated
  using (client_id = public.current_client_id());

-- Current knowledge version for a tenant: the highest document version.
-- Any ingestion that bumps a document version invalidates older entries.
create or replace function public.current_knowledge_version(p_client_id uuid)
returns bigint
language sql
stable
as $$
  select coalesce(max(version), 0) from public.documents where client_id = p_client_id;
$$;

-- Find a cached answer whose question is semantically near-identical.
-- Default threshold 0.95 cosine similarity is deliberately strict: the
-- cache must never serve an answer to a materially different question.
create or replace function public.find_cached_answer(
  p_client_id uuid,
  p_question_embedding vector(1536),
  p_language text default 'en',
  p_min_similarity double precision default 0.95
)
returns table (
  cache_id uuid,
  answer text,
  citations jsonb,
  similarity double precision
)
language plpgsql
as $$
declare
  v_id uuid;
begin
  select ac.id into v_id
  from public.answer_cache ac
  where ac.client_id = p_client_id
    and ac.language = p_language
    and ac.expires_at > now()
    and ac.knowledge_version = public.current_knowledge_version(p_client_id)
    and (1 - (ac.question_embedding <=> p_question_embedding)) >= p_min_similarity
  order by ac.question_embedding <=> p_question_embedding
  limit 1;

  if v_id is null then
    return;
  end if;

  update public.answer_cache
     set hit_count = hit_count + 1, last_hit_at = now()
   where id = v_id;

  return query
  select ac.id, ac.answer, ac.citations,
         (1 - (ac.question_embedding <=> p_question_embedding))::double precision
  from public.answer_cache ac
  where ac.id = v_id;
end;
$$;

create or replace function public.store_cached_answer(
  p_client_id uuid,
  p_question_text text,
  p_question_embedding vector(1536),
  p_language text,
  p_answer text,
  p_citations jsonb,
  p_source_chunk_ids uuid[] default '{}',
  p_ttl_days int default 7
)
returns uuid
language plpgsql
as $$
declare
  v_id uuid;
begin
  insert into public.answer_cache (
    client_id, question_text, question_embedding, language, answer,
    citations, source_chunk_ids, knowledge_version, expires_at
  ) values (
    p_client_id, p_question_text, p_question_embedding, coalesce(p_language, 'en'),
    p_answer, coalesce(p_citations, '[]'::jsonb), coalesce(p_source_chunk_ids, '{}'),
    public.current_knowledge_version(p_client_id),
    now() + make_interval(days => greatest(coalesce(p_ttl_days, 7), 1))
  )
  returning id into v_id;
  return v_id;
end;
$$;

-- Drop every cache entry for a tenant (call after bulk knowledge edits,
-- or rely on the knowledge_version check for automatic invalidation).
create or replace function public.invalidate_answer_cache(p_client_id uuid)
returns integer
language plpgsql
as $$
declare
  v_deleted integer;
begin
  delete from public.answer_cache where client_id = p_client_id;
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Embedding-based knowledge-gap clustering
--    Workflow C's lexical clustering misses paraphrases ("refund status?"
--    vs "where is my money back?"). Storing a question embedding lets
--    clustering use cosine similarity instead. Workflow B (or a backfill
--    job) writes the embedding when a gap is logged.
-- ---------------------------------------------------------------------
alter table public.unanswered_questions
  add column if not exists question_embedding vector(1536);

create index if not exists idx_unanswered_embedding
  on public.unanswered_questions using hnsw (question_embedding vector_cosine_ops);

-- Pending gaps with embeddings, most-asked first: the input set for
-- addons/clustering/cluster-by-embedding.js (or SQL-side grouping).
create or replace function public.gap_cluster_candidates(
  p_client_id uuid,
  p_limit int default 100
)
returns table (
  gap_id uuid,
  question text,
  occurrence_count integer,
  reason text,
  question_embedding vector(1536)
)
language sql
stable
as $$
  select uq.id, uq.question, uq.occurrence_count, uq.reason, uq.question_embedding
  from public.unanswered_questions uq
  where uq.client_id = p_client_id
    and uq.kb_status = 'pending'
    and uq.question_embedding is not null
  order by uq.occurrence_count desc, uq.last_seen_at desc
  limit greatest(coalesce(p_limit, 100), 1);
$$;

-- Nearest neighbours of one gap: quick "same question?" check for the
-- dashboard review UI.
create or replace function public.similar_gaps(
  p_client_id uuid,
  p_gap_id uuid,
  p_min_similarity double precision default 0.80,
  p_limit int default 10
)
returns table (
  gap_id uuid,
  question text,
  occurrence_count integer,
  similarity double precision
)
language sql
stable
as $$
  select uq.id, uq.question, uq.occurrence_count,
         (1 - (uq.question_embedding <=> src.question_embedding))::double precision
  from public.unanswered_questions uq
  join public.unanswered_questions src
    on src.id = p_gap_id and src.client_id = p_client_id
  where uq.client_id = p_client_id
    and uq.id <> p_gap_id
    and uq.question_embedding is not null
    and src.question_embedding is not null
    and (1 - (uq.question_embedding <=> src.question_embedding)) >= p_min_similarity
  order by uq.question_embedding <=> src.question_embedding
  limit greatest(coalesce(p_limit, 10), 1);
$$;

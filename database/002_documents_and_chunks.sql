-- ============================================================================
-- Migration 002: knowledge documents, chunks, ingestion bookkeeping
-- Embedding dimension 1536 = OpenAI text-embedding-3-small.
-- Changing embedding model/dimension requires re-embedding all chunks and
-- altering chunks.embedding to the new dimension.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- documents: one row per source document (page, article, file, Notion page).
-- Version history: a changed document updates content_hash and increments
-- version; previous chunk sets are replaced only after new embeddings succeed
-- (enforced by Workflow A). Removed documents are soft-deleted.
-- ----------------------------------------------------------------------------
create table if not exists public.documents (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients(id) on delete cascade,
  source        text not null,             -- google_drive | notion | website | shopify | zendesk | upload
  external_id   text,                      -- Drive file id, Notion page id, URL slug, help-center id
  title         text not null,
  url           text,
  content_hash  text not null,             -- SHA-256 of normalized cleaned text
  version       integer not null default 1 check (version >= 1),
  language      text not null default 'en',-- ISO 639-1 code
  tags          text[] not null default '{}',
  metadata      jsonb not null default '{}'::jsonb,
  is_active     boolean not null default true,
  last_synced_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create unique index if not exists uq_documents_client_source_external
  on public.documents (client_id, source, external_id)
  where external_id is not null;

create index if not exists idx_documents_client_active
  on public.documents (client_id, is_active);
create index if not exists idx_documents_client_language
  on public.documents (client_id, language);
create index if not exists idx_documents_tags_gin
  on public.documents using gin (tags);
create index if not exists idx_documents_content_hash
  on public.documents (client_id, content_hash);

drop trigger if exists trg_documents_updated_at on public.documents;
create trigger trg_documents_updated_at
  before update on public.documents
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- chunks: heading-aware 500-800 token chunks with 80-token overlap.
-- content already carries the contextual prefix
-- ("Document Title > Section > Subsection\n\n<chunk text>").
-- language and tags are denormalized from the parent document so hybrid
-- search filters run on one table.
-- content_tsv uses the 'simple' configuration so the same index works for
-- English, Arabic, Urdu, Spanish, French and German without per-language
-- dictionaries. Single-language English clients may switch to 'english'
-- for stemming; keep the query side in hybrid_search in sync.
-- ----------------------------------------------------------------------------
create table if not exists public.chunks (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients(id) on delete cascade,
  document_id   uuid not null references public.documents(id) on delete cascade,
  content       text not null,
  embedding     vector(1536) not null,
  metadata      jsonb not null default '{}'::jsonb,
  token_count   integer not null default 0 check (token_count >= 0),
  chunk_index   integer not null check (chunk_index >= 0),
  section_path  text,
  language      text not null default 'en',
  tags          text[] not null default '{}',
  content_tsv   tsvector generated always as (to_tsvector('simple', content)) stored,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (document_id, chunk_index)
);

-- Vector similarity (cosine). HNSW tuned for ~30k-1M chunks per database.
create index if not exists idx_chunks_embedding_hnsw
  on public.chunks using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

-- Keyword search.
create index if not exists idx_chunks_content_tsv_gin
  on public.chunks using gin (content_tsv);

create index if not exists idx_chunks_tags_gin
  on public.chunks using gin (tags);
create index if not exists idx_chunks_client_language
  on public.chunks (client_id, language);
create index if not exists idx_chunks_document
  on public.chunks (document_id, chunk_index);
create index if not exists idx_chunks_metadata_gin
  on public.chunks using gin (metadata jsonb_path_ops);

drop trigger if exists trg_chunks_updated_at on public.chunks;
create trigger trg_chunks_updated_at
  before update on public.chunks
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- ingestion_runs: one row per Workflow A execution.
-- ----------------------------------------------------------------------------
create table if not exists public.ingestion_runs (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  trigger_source  text not null default 'schedule',  -- schedule | webhook | drive_watcher | manual
  status          text not null default 'running'
                    check (status in ('running', 'succeeded', 'partial', 'failed')),
  documents_seen    integer not null default 0,
  documents_changed integer not null default 0,
  documents_skipped integer not null default 0,
  documents_removed integer not null default 0,
  chunks_written    integer not null default 0,
  tokens_embedded   integer not null default 0,
  estimated_cost_usd numeric(12, 6) not null default 0,
  error_count       integer not null default 0,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  metadata        jsonb not null default '{}'::jsonb
);

create index if not exists idx_ingestion_runs_client_started
  on public.ingestion_runs (client_id, started_at desc);

-- ----------------------------------------------------------------------------
-- ingestion_errors: retry queue for documents that failed extraction or
-- embedding after Workflow A retries. An admin alert fires on insert.
-- ----------------------------------------------------------------------------
create table if not exists public.ingestion_errors (
  id            uuid primary key default gen_random_uuid(),
  client_id     uuid not null references public.clients(id) on delete cascade,
  run_id        uuid references public.ingestion_runs(id) on delete set null,
  source        text not null,
  external_id   text,
  title         text,
  url           text,
  stage         text not null check (stage in ('fetch', 'extract', 'chunk', 'embed', 'upsert')),
  error_message text not null,
  retry_count   integer not null default 0,
  next_retry_at timestamptz not null default now(),
  status        text not null default 'pending'
                  check (status in ('pending', 'retrying', 'resolved', 'dead_letter')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_ingestion_errors_retry
  on public.ingestion_errors (client_id, status, next_retry_at);

drop trigger if exists trg_ingestion_errors_updated_at on public.ingestion_errors;
create trigger trg_ingestion_errors_updated_at
  before update on public.ingestion_errors
  for each row execute function public.set_updated_at();

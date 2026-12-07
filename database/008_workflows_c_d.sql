-- ============================================================================
-- AI Customer Support Agent (RAG)
-- Migration 008: knowledge-gap review fields (Workflow C) + reports (Workflow D)
-- Target: Supabase Postgres 15+. Safe to run after migrations 001-007.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Knowledge-gap review lifecycle extensions
--    kb_status gains 'ignored' for stale one-off gaps the daily review retires.
-- ----------------------------------------------------------------------------
alter table public.unanswered_questions
  drop constraint if exists unanswered_questions_kb_status_check;

alter table public.unanswered_questions
  add constraint unanswered_questions_kb_status_check
  check (kb_status in ('pending', 'drafted', 'approved', 'ingested', 'rejected', 'ignored'));

alter table public.unanswered_questions
  add column if not exists draft_title text,
  add column if not exists draft_tags text[] not null default '{}',
  add column if not exists draft_confidence numeric(4, 3)
    check (draft_confidence is null or (draft_confidence >= 0 and draft_confidence <= 1)),
  add column if not exists needs_verification jsonb not null default '[]'::jsonb,
  add column if not exists published_document_id uuid
    references public.documents(id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists reviewed_by text,
  add column if not exists review_note text;

create index if not exists idx_unanswered_review_queue
  on public.unanswered_questions (client_id, kb_status, occurrence_count desc, last_seen_at desc);

-- ----------------------------------------------------------------------------
-- 2. Analytics reports (Workflow D stores every generated report)
-- ----------------------------------------------------------------------------
create table if not exists public.reports (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  report_type     text not null check (report_type in ('daily', 'weekly', 'manual', 'health')),
  period_start    date not null,
  period_end      date not null,
  metrics         jsonb not null default '{}'::jsonb,
  insights        text,
  alerts          jsonb not null default '[]'::jsonb,
  delivered_to    jsonb not null default '[]'::jsonb,
  created_at      timestamptz not null default now(),
  check (period_end >= period_start)
);

create index if not exists idx_reports_client_created
  on public.reports (client_id, created_at desc);

alter table public.reports enable row level security;

drop policy if exists reports_tenant_read on public.reports;
create policy reports_tenant_read on public.reports
  for select to authenticated
  using (client_id = public.current_client_id());

-- Writes happen through the n8n service role, which bypasses RLS and filters
-- client_id in every query (same pattern as migrations 001-007).

comment on table public.reports is
  'Workflow D analytics reports: KPI snapshot, LLM insights, threshold alerts and delivery record.';
comment on column public.unanswered_questions.drafted_faq is
  'Workflow C draft article (Markdown) awaiting human approval; [VERIFY: ...] markers flag facts a human must confirm.';

-- ============================================================================
-- AI Customer Support Agent (RAG)
-- Migration 001: extensions, tenant registry, shared helpers
-- Target: Supabase Postgres 15+ with pgvector 0.7+
-- Run order: 001 -> 002 -> 003 -> 004 -> 005 -> 006 -> 007 (optional seed)
-- ============================================================================

create extension if not exists pgcrypto;
create extension if not exists vector;
create extension if not exists pg_trgm;

-- ----------------------------------------------------------------------------
-- Shared updated_at trigger
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ----------------------------------------------------------------------------
-- Tenant registry. One row per client (store / SaaS company).
-- Every other table carries client_id and references this table.
-- ----------------------------------------------------------------------------
create table if not exists public.clients (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,
  name        text not null,
  -- Mirror of client-config.json for SQL-side access (thresholds, hours).
  -- The JSON file remains the operator-facing source of truth; the ingestion
  -- workflow syncs it here on every run.
  config      jsonb not null default '{}'::jsonb,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

drop trigger if exists trg_clients_updated_at on public.clients;
create trigger trg_clients_updated_at
  before update on public.clients
  for each row execute function public.set_updated_at();

comment on table public.clients is
  'Tenant registry. slug is the stable human-readable client key used in Pinecone namespaces and n8n credentials naming.';

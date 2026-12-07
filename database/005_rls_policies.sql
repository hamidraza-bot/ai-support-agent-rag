-- ============================================================================
-- Migration 005: Row Level Security (multi-tenant isolation)
--
-- Model:
--   * n8n connects with the Supabase service_role key, which bypasses RLS.
--     Tenant isolation for workflow traffic is enforced by the mandatory
--     client_id filter in every query and in hybrid_search.
--   * Human-facing access (admin dashboard, client logins) uses the
--     `authenticated` role. Policies below restrict every row to the
--     caller's client_id claim.
--   * The `anon` role gets no policies and therefore no access. The public
--     chat widget never talks to Postgres directly; it talks to the n8n
--     webhook, which authenticates with HMAC/API key (Deliverable 13).
--
-- The client_id claim is read from the JWT (`client_id` claim set by your
-- auth hook) or from the `app.current_client_id` session setting for
-- direct SQL sessions.
-- ============================================================================

create or replace function public.current_client_id()
returns uuid
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('app.current_client_id', true), '')::uuid,
    nullif(auth.jwt() ->> 'client_id', '')::uuid
  );
$$;

-- Helper note: auth.jwt() exists on Supabase. On plain Postgres without the
-- auth schema, replace the second coalesce argument with a literal null.

alter table public.clients               enable row level security;
alter table public.documents             enable row level security;
alter table public.chunks                enable row level security;
alter table public.ingestion_runs        enable row level security;
alter table public.ingestion_errors      enable row level security;
alter table public.customers             enable row level security;
alter table public.conversations         enable row level security;
alter table public.messages              enable row level security;
alter table public.tickets               enable row level security;
alter table public.escalations           enable row level security;
alter table public.feedback              enable row level security;
alter table public.unanswered_questions  enable row level security;
alter table public.audit_log             enable row level security;

-- clients: a tenant can see and update only its own registry row.
drop policy if exists clients_tenant_select on public.clients;
create policy clients_tenant_select on public.clients
  for select to authenticated
  using (id = public.current_client_id());

drop policy if exists clients_tenant_update on public.clients;
create policy clients_tenant_update on public.clients
  for update to authenticated
  using (id = public.current_client_id())
  with check (id = public.current_client_id());

-- Tenant-scoped tables: full CRUD within the caller's client_id.
-- One policy set per table, generated explicitly so the migration stays
-- readable and auditable.

drop policy if exists documents_tenant_all on public.documents;
create policy documents_tenant_all on public.documents
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists chunks_tenant_all on public.chunks;
create policy chunks_tenant_all on public.chunks
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists ingestion_runs_tenant_all on public.ingestion_runs;
create policy ingestion_runs_tenant_all on public.ingestion_runs
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists ingestion_errors_tenant_all on public.ingestion_errors;
create policy ingestion_errors_tenant_all on public.ingestion_errors
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists customers_tenant_all on public.customers;
create policy customers_tenant_all on public.customers
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists conversations_tenant_all on public.conversations;
create policy conversations_tenant_all on public.conversations
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists messages_tenant_all on public.messages;
create policy messages_tenant_all on public.messages
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists tickets_tenant_all on public.tickets;
create policy tickets_tenant_all on public.tickets
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists escalations_tenant_all on public.escalations;
create policy escalations_tenant_all on public.escalations
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists feedback_tenant_all on public.feedback;
create policy feedback_tenant_all on public.feedback
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

drop policy if exists unanswered_tenant_all on public.unanswered_questions;
create policy unanswered_tenant_all on public.unanswered_questions
  for all to authenticated
  using (client_id = public.current_client_id())
  with check (client_id = public.current_client_id());

-- audit_log is append-only for tenants: read own rows, insert own rows,
-- never update or delete (deletion happens only via delete_customer_data
-- under the service role, which leaves a tombstone row).
drop policy if exists audit_tenant_select on public.audit_log;
create policy audit_tenant_select on public.audit_log
  for select to authenticated
  using (client_id = public.current_client_id());

drop policy if exists audit_tenant_insert on public.audit_log;
create policy audit_tenant_insert on public.audit_log
  for insert to authenticated
  with check (client_id = public.current_client_id());

-- Grants: RLS still applies on top of these. anon receives nothing.
grant select, insert, update, delete on
  public.clients, public.documents, public.chunks, public.ingestion_runs,
  public.ingestion_errors, public.customers, public.conversations,
  public.messages, public.tickets, public.escalations, public.feedback,
  public.unanswered_questions
to authenticated;

grant select, insert on public.audit_log to authenticated;

grant execute on function public.hybrid_search(uuid, text, vector, integer, text, text[], double precision, integer, integer) to authenticated;
grant execute on function public.vector_search(uuid, vector, integer, text, text[], double precision) to authenticated;
-- delete_customer_data is intentionally NOT granted to authenticated;
-- it runs through the service-role workflow with human approval
-- (Deliverable 13).

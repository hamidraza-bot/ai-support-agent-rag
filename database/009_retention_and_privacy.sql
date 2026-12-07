-- =====================================================================
-- 009_retention_and_privacy.sql
-- AI Customer Support Agent (RAG) — data-retention and privacy tooling
-- Target: Supabase Postgres 15+
--
-- Adds:
--   * export_customer_data(client_id, email)  -> DSAR / data-portability export
--   * anonymize_customer(client_id, email)    -> strip PII, keep aggregates
--   * purge_expired_conversations(days)       -> retention purge (all tenants)
--   * purge_expired_conversations_for_client(client_id, days)
--
-- delete_customer_data (migration 004) remains the full-erasure path.
-- All functions are service-role only: they are revoked from `authenticated`
-- and `anon`, and every call writes a PII-free audit tombstone where a
-- client context exists.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. DSAR export: everything stored about one customer, as one JSON doc.
--    Use for GDPR Art. 15/20 and CCPA/CPRA access requests.
-- ---------------------------------------------------------------------
create or replace function public.export_customer_data(
  p_client_id uuid,
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_customer jsonb;
  v_result jsonb;
begin
  if p_email is null or btrim(p_email) = '' then
    raise exception 'export_customer_data requires a non-empty email';
  end if;

  select to_jsonb(c) into v_customer
  from public.customers c
  where c.client_id = p_client_id
    and lower(c.email) = lower(btrim(p_email));

  select jsonb_build_object(
    'exported_at', now(),
    'client_id', p_client_id,
    'customer', v_customer,
    'conversations', coalesce((
      select jsonb_agg(to_jsonb(cv) order by cv.started_at)
      from public.conversations cv
      where cv.client_id = p_client_id
        and lower(cv.customer_email) = lower(btrim(p_email))
    ), '[]'::jsonb),
    'messages', coalesce((
      select jsonb_agg(to_jsonb(m) order by m.created_at)
      from public.messages m
      join public.conversations cv on cv.id = m.conversation_id
      where cv.client_id = p_client_id
        and lower(cv.customer_email) = lower(btrim(p_email))
    ), '[]'::jsonb),
    'tickets', coalesce((
      select jsonb_agg(to_jsonb(t) order by t.created_at)
      from public.tickets t
      join public.conversations cv on cv.id = t.conversation_id
      where cv.client_id = p_client_id
        and lower(cv.customer_email) = lower(btrim(p_email))
    ), '[]'::jsonb),
    'feedback', coalesce((
      select jsonb_agg(to_jsonb(f) order by f.created_at)
      from public.feedback f
      join public.conversations cv on cv.id = f.conversation_id
      where cv.client_id = p_client_id
        and lower(cv.customer_email) = lower(btrim(p_email))
    ), '[]'::jsonb)
  ) into v_result;

  insert into public.audit_log (client_id, event_type, decision_path)
  values (p_client_id, 'customer_data_deleted',
          jsonb_build_object('action', 'dsar_export', 'email_hash', md5(lower(btrim(p_email)))));

  return v_result;
end;
$$;

-- ---------------------------------------------------------------------
-- 2. Anonymize: remove direct identifiers but keep conversation rows so
--    aggregate analytics stay intact. Use when the client wants stats
--    continuity instead of full erasure.
-- ---------------------------------------------------------------------
create or replace function public.anonymize_customer(
  p_client_id uuid,
  p_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_customers int;
  v_conversations int;
  v_messages int;
begin
  if v_email = '' then
    raise exception 'anonymize_customer requires a non-empty email';
  end if;

  update public.customers
     set email = 'anonymized+' || id::text || '@deleted.invalid',
         name = null,
         phone = null,
         metadata = '{}'::jsonb
   where client_id = p_client_id and lower(email) = v_email;
  get diagnostics v_customers = row_count;

  -- Capture the customer's conversation ids first; the email match below
  -- is the only link between the customer and their messages.
  create temp table _anon_conversations on commit drop as
    select id from public.conversations
     where client_id = p_client_id and lower(customer_email) = v_email;

  update public.conversations
     set customer_email = null,
         customer_name = null,
         summary = null,
         metadata = '{}'::jsonb
   where id in (select id from _anon_conversations);
  get diagnostics v_conversations = row_count;

  -- Message bodies can contain anything the customer typed; replace the
  -- customer-authored text while keeping intent/decision/latency metrics.
  update public.messages m
     set content = '[anonymized]',
         content_redacted = '[anonymized]'
   where m.conversation_id in (select id from _anon_conversations)
     and m.role = 'customer'
     and m.content <> '[anonymized]';
  get diagnostics v_messages = row_count;

  drop table _anon_conversations;

  insert into public.audit_log (client_id, event_type, decision_path)
  values (p_client_id, 'customer_data_deleted',
          jsonb_build_object('action', 'anonymize', 'email_hash', md5(v_email),
                             'customers', v_customers, 'conversations', v_conversations,
                             'messages', v_messages));

  return jsonb_build_object('customers', v_customers,
                            'conversations', v_conversations,
                            'messages', v_messages);
end;
$$;

-- ---------------------------------------------------------------------
-- 3. Retention purge: delete closed conversations older than the
--    retention window. Children (messages, tickets, escalations,
--    feedback) cascade; audit_log rows survive with conversation_id
--    set to null, preserving the compliance trail without PII.
--    Schedule weekly (Supabase pg_cron or Workflow D maintenance step).
-- ---------------------------------------------------------------------
create or replace function public.purge_expired_conversations_for_client(
  p_client_id uuid,
  p_retention_days int default 365
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_deleted int;
  v_customers int;
begin
  if p_retention_days is null or p_retention_days < 30 then
    raise exception 'retention window must be at least 30 days';
  end if;

  delete from public.conversations
   where client_id = p_client_id
     and status in ('resolved', 'closed')
     and started_at < now() - make_interval(days => p_retention_days);
  get diagnostics v_deleted = row_count;

  -- Customers with no remaining conversations and no activity inside the
  -- window are removed as well.
  delete from public.customers cu
   where cu.client_id = p_client_id
     and cu.updated_at < now() - make_interval(days => p_retention_days)
     and not exists (
       select 1 from public.conversations cv where cv.customer_pk = cu.id
     );
  get diagnostics v_customers = row_count;

  insert into public.audit_log (client_id, event_type, decision_path)
  values (p_client_id, 'customer_data_deleted',
          jsonb_build_object('action', 'retention_purge',
                             'retention_days', p_retention_days,
                             'conversations_deleted', v_deleted,
                             'customers_deleted', v_customers));

  return jsonb_build_object('conversations_deleted', v_deleted,
                            'customers_deleted', v_customers);
end;
$$;

create or replace function public.purge_expired_conversations(
  p_retention_days int default 365
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_total_conv int := 0;
  v_total_cust int := 0;
  v_part jsonb;
begin
  for r in select id from public.clients loop
    v_part := public.purge_expired_conversations_for_client(r.id, p_retention_days);
    v_total_conv := v_total_conv + (v_part ->> 'conversations_deleted')::int;
    v_total_cust := v_total_cust + (v_part ->> 'customers_deleted')::int;
  end loop;
  return jsonb_build_object('conversations_deleted', v_total_conv,
                            'customers_deleted', v_total_cust);
end;
$$;

-- ---------------------------------------------------------------------
-- 4. Lock down: privacy functions are service-role only.
-- ---------------------------------------------------------------------
revoke all on function public.export_customer_data(uuid, text) from public, anon, authenticated;
revoke all on function public.anonymize_customer(uuid, text) from public, anon, authenticated;
revoke all on function public.purge_expired_conversations_for_client(uuid, int) from public, anon, authenticated;
revoke all on function public.purge_expired_conversations(int) from public, anon, authenticated;

-- Optional pg_cron schedule (enable the pg_cron extension first):
--   select cron.schedule('support-agent-retention', '30 3 * * 0',
--     $$select public.purge_expired_conversations(365)$$);

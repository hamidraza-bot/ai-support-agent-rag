-- ============================================================================
-- Migration 006: analytics views (consumed by Workflow D, Looker Studio
-- and Metabase). Definitions are fixed here so every report agrees.
--
-- Deflection: a conversation counts as deflected when it reached
-- resolved/closed with no escalation row. Deflection rate =
-- deflected / (deflected + escalated conversations).
-- ============================================================================

create or replace view public.v_daily_metrics as
select
  c.client_id,
  date_trunc('day', c.started_at)::date as day,
  count(*) as conversations,
  count(*) filter (where c.status in ('resolved', 'closed')) as resolved_conversations,
  count(distinct e.conversation_id) as escalated_conversations,
  count(*) filter (
    where c.status in ('resolved', 'closed')
      and not exists (
        select 1 from public.escalations e2 where e2.conversation_id = c.id
      )
  ) as deflected_conversations,
  round(
    count(*) filter (
      where c.status in ('resolved', 'closed')
        and not exists (
          select 1 from public.escalations e3 where e3.conversation_id = c.id
        )
    )::numeric
    / nullif(
        count(*) filter (
          where c.status in ('resolved', 'closed')
            and not exists (
              select 1 from public.escalations e4 where e4.conversation_id = c.id
            )
        ) + count(distinct e.conversation_id), 0),
    4
  ) as deflection_rate,
  round(avg(c.csat_score)::numeric, 2) as avg_csat,
  count(c.csat_score) as csat_responses
from public.conversations c
left join public.escalations e on e.conversation_id = c.id
group by c.client_id, date_trunc('day', c.started_at)::date;

create or replace view public.v_message_performance as
select
  m.client_id,
  date_trunc('day', m.created_at)::date as day,
  count(*) filter (where m.role = 'assistant') as assistant_messages,
  round(avg(m.latency_ms) filter (where m.role = 'assistant')::numeric, 0) as avg_latency_ms,
  round(
    (percentile_cont(0.95) within group (order by m.latency_ms)
      filter (where m.role = 'assistant'))::numeric, 0
  ) as p95_latency_ms,
  sum(m.total_tokens) as total_tokens,
  round(sum(m.estimated_cost_usd)::numeric, 4) as total_cost_usd,
  round(
    sum(m.estimated_cost_usd)::numeric
    / nullif(count(distinct m.conversation_id), 0), 4
  ) as cost_per_conversation_usd,
  count(*) filter (where m.decision = 'answered') as answered,
  count(*) filter (where m.decision = 'answered_with_tool') as answered_with_tool,
  count(*) filter (where m.decision = 'escalated') as escalated,
  count(*) filter (where m.decision = 'refused_injection') as injections_blocked,
  count(*) filter (where m.decision = 'fallback_error') as fallbacks
from public.messages m
group by m.client_id, date_trunc('day', m.created_at)::date;

create or replace view public.v_top_intents as
select
  m.client_id,
  date_trunc('day', m.created_at)::date as day,
  m.intent,
  count(*) as messages,
  round(avg(m.intent_confidence)::numeric, 4) as avg_confidence
from public.messages m
where m.intent is not null
group by m.client_id, date_trunc('day', m.created_at)::date, m.intent;

create or replace view public.v_escalation_reasons as
select
  e.client_id,
  date_trunc('day', e.created_at)::date as day,
  e.reason,
  count(*) as escalations,
  round(avg(e.top_retrieval_score)::numeric, 4) as avg_top_retrieval_score
from public.escalations e
group by e.client_id, date_trunc('day', e.created_at)::date, e.reason;

create or replace view public.v_feedback_summary as
select
  f.client_id,
  date_trunc('day', f.created_at)::date as day,
  count(*) filter (where f.rating_type = 'thumbs' and f.thumbs_value = 'up') as thumbs_up,
  count(*) filter (where f.rating_type = 'thumbs' and f.thumbs_value = 'down') as thumbs_down,
  round(
    count(*) filter (where f.rating_type = 'thumbs' and f.thumbs_value = 'up')::numeric
    / nullif(count(*) filter (where f.rating_type = 'thumbs'), 0), 4
  ) as thumbs_up_rate,
  round(avg(f.csat_value)::numeric, 2) as avg_csat,
  count(f.csat_value) as csat_responses
from public.feedback f
group by f.client_id, date_trunc('day', f.created_at)::date;

create or replace view public.v_knowledge_gaps as
select
  u.client_id,
  u.id,
  u.question,
  u.language,
  u.intent,
  u.reason,
  u.occurrence_count,
  u.kb_status,
  u.suggest_kb,
  u.first_seen_at,
  u.last_seen_at
from public.unanswered_questions u
where u.kb_status in ('pending', 'drafted')
order by u.occurrence_count desc, u.last_seen_at desc;

create or replace view public.v_knowledge_health as
select
  d.client_id,
  count(*) filter (where d.is_active) as active_documents,
  count(*) filter (where not d.is_active) as inactive_documents,
  (select count(*) from public.chunks ch where ch.client_id = d.client_id) as total_chunks,
  max(d.last_synced_at) as last_sync_at,
  (select count(*) from public.ingestion_errors ie
    where ie.client_id = d.client_id and ie.status in ('pending', 'retrying', 'dead_letter')
  ) as open_ingestion_errors
from public.documents d
group by d.client_id;

-- Views inherit the caller's RLS on underlying tables in Postgres 15+
-- when security_invoker is set; set it explicitly so tenant dashboards
-- can never see another client's aggregates.
alter view public.v_daily_metrics        set (security_invoker = true);
alter view public.v_message_performance  set (security_invoker = true);
alter view public.v_top_intents          set (security_invoker = true);
alter view public.v_escalation_reasons   set (security_invoker = true);
alter view public.v_feedback_summary     set (security_invoker = true);
alter view public.v_knowledge_gaps       set (security_invoker = true);
alter view public.v_knowledge_health     set (security_invoker = true);

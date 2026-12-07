-- ============================================================================
-- Migration 003: customers, conversations, messages, tickets, escalations,
-- feedback, unanswered questions, audit log
-- ============================================================================

-- ----------------------------------------------------------------------------
-- customers: lightweight identity for VIP rules and repeat-issue detection.
-- Populated from channel profiles and commerce lookups; never required for
-- anonymous widget visitors (conversations.customer_id then holds a
-- session-scoped identifier).
-- ----------------------------------------------------------------------------
create table if not exists public.customers (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  external_id     text,                    -- Shopify/WooCommerce customer id
  email           text,
  name            text,
  phone           text,
  language        text,
  is_vip          boolean not null default false,
  total_orders    integer not null default 0,
  total_spent     numeric(12, 2) not null default 0,
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists uq_customers_client_email
  on public.customers (client_id, lower(email)) where email is not null;
create unique index if not exists uq_customers_client_external
  on public.customers (client_id, external_id) where external_id is not null;

drop trigger if exists trg_customers_updated_at on public.customers;
create trigger trg_customers_updated_at
  before update on public.customers
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- conversations: one row per customer conversation across all channels.
-- ----------------------------------------------------------------------------
create table if not exists public.conversations (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  customer_pk     uuid references public.customers(id) on delete set null,
  channel         text not null check (channel in ('web_widget', 'whatsapp', 'email', 'slack', 'telegram', 'api')),
  external_conversation_id text,
  customer_id     text,                    -- channel-native id (session id, WA number hash, email)
  customer_name   text,
  customer_email  text,
  language        text not null default 'en',
  status          text not null default 'active'
                    check (status in ('active', 'escalated', 'resolved', 'closed')),
  last_intent     text,
  sentiment       text check (sentiment in ('positive', 'neutral', 'negative', 'angry')),
  summary         text,                    -- rolling summary of older history
  csat_score      integer check (csat_score between 1 and 5),
  message_count   integer not null default 0,
  metadata        jsonb not null default '{}'::jsonb,
  started_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  resolved_at     timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_conversations_client_started
  on public.conversations (client_id, started_at desc);
create index if not exists idx_conversations_client_status
  on public.conversations (client_id, status);
create index if not exists idx_conversations_client_email
  on public.conversations (client_id, lower(customer_email));
create unique index if not exists uq_conversations_external
  on public.conversations (client_id, channel, external_conversation_id)
  where external_conversation_id is not null;

drop trigger if exists trg_conversations_updated_at on public.conversations;
create trigger trg_conversations_updated_at
  before update on public.conversations
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- messages: every customer, assistant, human and system message, with the
-- full retrieval / model / decision trail for assistant messages.
-- content stores the message as sent; content_redacted stores the PII-masked
-- copy used by analytics and exports. Logs and reports must read
-- content_redacted, never content, outside the ticket view.
-- ----------------------------------------------------------------------------
create table if not exists public.messages (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.clients(id) on delete cascade,
  conversation_id   uuid not null references public.conversations(id) on delete cascade,
  role              text not null check (role in ('customer', 'assistant', 'human', 'system')),
  channel           text not null default 'web_widget',
  content           text not null,
  content_redacted  text,
  language          text,
  intent            text check (intent in (
                      'faq', 'order_status', 'refund_return', 'billing',
                      'technical_issue', 'complaint', 'sales_question',
                      'human_request', 'smalltalk', 'out_of_scope')),
  intent_confidence numeric(5, 4) check (intent_confidence between 0 and 1),
  sentiment         text check (sentiment in ('positive', 'neutral', 'negative', 'angry')),
  retrieved_chunk_ids uuid[] not null default '{}',
  retrieval_scores  jsonb not null default '[]'::jsonb,  -- [{chunk_id, vector_score, keyword_score, rrf_score, rerank_score}]
  citations         jsonb not null default '[]'::jsonb,  -- [{marker, document_id, title, url}]
  tool_calls        jsonb not null default '[]'::jsonb,  -- [{tool, verified, result_summary}]
  model             text,
  prompt_tokens     integer not null default 0,
  completion_tokens integer not null default 0,
  total_tokens      integer not null default 0,
  estimated_cost_usd numeric(12, 6) not null default 0,
  latency_ms        integer check (latency_ms >= 0),
  decision          text check (decision in (
                      'answered', 'answered_with_tool', 'escalated',
                      'refused_out_of_scope', 'refused_injection',
                      'rate_limited', 'fallback_error')),
  groundedness      jsonb,                 -- {passed, unsupported_claims[], attempts}
  injection_flag    boolean not null default false,
  metadata          jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now()
);

create index if not exists idx_messages_conversation_created
  on public.messages (conversation_id, created_at);
create index if not exists idx_messages_client_created
  on public.messages (client_id, created_at desc);
create index if not exists idx_messages_client_intent
  on public.messages (client_id, intent, created_at desc);
create index if not exists idx_messages_client_decision
  on public.messages (client_id, decision, created_at desc);

-- ----------------------------------------------------------------------------
-- tickets: the helpdesk record for every escalated (and, optionally, every)
-- conversation. Created in Postgres first; the external helpdesk id is
-- filled in after the Zendesk/Freshdesk/Zoho/HubSpot/Sheets call succeeds,
-- so a helpdesk outage can never lose a ticket.
-- ----------------------------------------------------------------------------
create table if not exists public.tickets (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.clients(id) on delete cascade,
  conversation_id   uuid not null references public.conversations(id) on delete cascade,
  helpdesk          text not null default 'zendesk'
                      check (helpdesk in ('zendesk', 'freshdesk', 'zoho_desk', 'hubspot', 'google_sheets', 'email')),
  external_ticket_id text,
  external_url      text,
  title             text not null,
  description       text,
  status            text not null default 'open'
                      check (status in ('open', 'pending', 'solved', 'closed')),
  priority          text not null default 'normal'
                      check (priority in ('low', 'normal', 'high', 'urgent')),
  intent            text,
  sentiment         text,
  tags              text[] not null default '{}',
  customer_name     text,
  customer_email    text,
  order_reference   text,                  -- order number as supplied by the customer
  order_data        jsonb,                 -- verified tool result only
  ai_summary        text,
  suggested_reply   text,
  transcript        text,
  assigned_to       text,
  human_answer      text,                   -- final human resolution (Workflow C)
  metadata          jsonb not null default '{}'::jsonb,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  resolved_at       timestamptz
);

create index if not exists idx_tickets_client_status
  on public.tickets (client_id, status, created_at desc);
create index if not exists idx_tickets_conversation
  on public.tickets (conversation_id);

drop trigger if exists trg_tickets_updated_at on public.tickets;
create trigger trg_tickets_updated_at
  before update on public.tickets
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- escalations: why each handoff happened. One row per escalation event.
-- ----------------------------------------------------------------------------
create table if not exists public.escalations (
  id                uuid primary key default gen_random_uuid(),
  client_id         uuid not null references public.clients(id) on delete cascade,
  conversation_id   uuid not null references public.conversations(id) on delete cascade,
  ticket_id         uuid references public.tickets(id) on delete set null,
  reason            text not null check (reason in (
                      'low_retrieval_score', 'no_relevant_context',
                      'groundedness_failed', 'human_requested',
                      'negative_sentiment', 'vip_customer',
                      'legal_safety_payment', 'repeated_issue',
                      'refund_above_limit', 'low_intent_confidence',
                      'system_fallback', 'out_of_scope')),
  trigger_detail    jsonb not null default '{}'::jsonb,
  top_retrieval_score numeric(8, 6),
  groundedness_passed boolean,
  priority          text not null default 'normal'
                      check (priority in ('low', 'normal', 'high', 'urgent')),
  slack_notified    boolean not null default false,
  created_at        timestamptz not null default now()
);

create index if not exists idx_escalations_client_created
  on public.escalations (client_id, created_at desc);
create index if not exists idx_escalations_client_reason
  on public.escalations (client_id, reason, created_at desc);

-- ----------------------------------------------------------------------------
-- feedback: thumbs up/down per answer and the end-of-conversation CSAT.
-- ----------------------------------------------------------------------------
create table if not exists public.feedback (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  message_id      uuid references public.messages(id) on delete set null,
  rating_type     text not null check (rating_type in ('thumbs', 'csat')),
  thumbs_value    text check (thumbs_value in ('up', 'down')),
  csat_value      integer check (csat_value between 1 and 5),
  comment         text,
  created_at      timestamptz not null default now(),
  check (
    (rating_type = 'thumbs' and thumbs_value is not null and csat_value is null) or
    (rating_type = 'csat' and csat_value is not null and thumbs_value is null)
  )
);

create index if not exists idx_feedback_client_created
  on public.feedback (client_id, created_at desc);
create index if not exists idx_feedback_message
  on public.feedback (message_id);

-- ----------------------------------------------------------------------------
-- unanswered_questions: the knowledge-gap queue (Workflow C).
-- occurrence_count is incremented when the same normalized question recurs.
-- ----------------------------------------------------------------------------
create table if not exists public.unanswered_questions (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id      uuid references public.messages(id) on delete set null,
  question        text not null,
  normalized_question text not null,
  language        text not null default 'en',
  intent          text,
  reason          text not null check (reason in (
                    'no_relevant_context', 'low_retrieval_score',
                    'groundedness_failed', 'escalated', 'thumbs_down',
                    'human_resolved')),
  human_answer    text,
  suggest_kb      boolean not null default true,
  kb_status       text not null default 'pending'
                    check (kb_status in ('pending', 'drafted', 'approved', 'ingested', 'rejected')),
  drafted_faq     text,
  occurrence_count integer not null default 1 check (occurrence_count >= 1),
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create index if not exists idx_unanswered_client_status_count
  on public.unanswered_questions (client_id, kb_status, occurrence_count desc);
create index if not exists idx_unanswered_client_normalized
  on public.unanswered_questions (client_id, normalized_question);

drop trigger if exists trg_unanswered_updated_at on public.unanswered_questions;
create trigger trg_unanswered_updated_at
  before update on public.unanswered_questions
  for each row execute function public.set_updated_at();

-- ----------------------------------------------------------------------------
-- audit_log: append-only decision trail. One row per pipeline decision that
-- matters for review (retrieval, tool verification, groundedness verdict,
-- escalation, injection block, fallback). For clients past ~1M rows,
-- partition this table monthly by created_at (see setup guide).
-- ----------------------------------------------------------------------------
create table if not exists public.audit_log (
  id              uuid primary key default gen_random_uuid(),
  client_id       uuid not null references public.clients(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_id      uuid references public.messages(id) on delete set null,
  event_type      text not null check (event_type in (
                    'retrieval', 'tool_call', 'tool_verification_failed',
                    'groundedness', 'escalation', 'injection_blocked',
                    'rate_limited', 'fallback', 'answer_sent',
                    'ticket_created', 'customer_data_deleted')),
  decision_path   jsonb not null default '{}'::jsonb,
  retrieved_chunk_ids uuid[] not null default '{}',
  scores          jsonb not null default '{}'::jsonb,
  model           text,
  total_tokens    integer not null default 0,
  latency_ms      integer check (latency_ms >= 0),
  created_at      timestamptz not null default now()
);

create index if not exists idx_audit_client_created
  on public.audit_log (client_id, created_at desc);
create index if not exists idx_audit_conversation
  on public.audit_log (conversation_id, created_at);
create index if not exists idx_audit_event
  on public.audit_log (client_id, event_type, created_at desc);

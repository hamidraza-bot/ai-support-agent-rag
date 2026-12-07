# Workflow B — Support Chat Agent (n8n)

**File:** `n8n-workflow-b-support-chat-agent.json`  
**Targets:** n8n 1.70+ · Supabase Postgres 15+ with pgvector (migrations 001–006 applied, knowledge ingested by Workflow A)  
**Nodes:** 133 (130 functional + 3 sticky notes) · **Connections:** 164 main + 6 AI (1 chat model, 5 tools)

Workflow B is the core of the product: it receives customer messages on every channel, answers **only** from retrieved knowledge with citations, verifies order lookups in code before revealing anything, checks every draft answer for groundedness, and escalates to a human with full context whenever a guardrail trips.

## How it works

```
Channels: web widget webhook · WhatsApp (Twilio/Meta) · Gmail · Slack · Telegram (disabled by default)
  → Normalize to one schema {channel, customer_id, message, language, attachments}
  → Load client config → ensure conversation → STORE customer message (before any LLM call)
  → Safety: PII redaction for logs · prompt-injection detection · spam score · rate limits
      blocked → safe localized refusal, logged, no LLM cost
  → Memory: last 10 messages + running summary (auto-summarized on long conversations)
  → Intent classification (cheap model, strict JSON: intent, confidence, sentiment, urgency)
  → Query rewriting for follow-ups (standalone query + up to 2 variants)
  → Hybrid retrieval (vector + keyword, RRF) → Cohere rerank (RRF fallback) → relevance threshold
  → Route: human request / no context → escalation · out of scope → refusal · else → AI Agent
  → AI Agent (strong model) with 5 tools, strict grounding system prompt, citations required
  → Groundedness check (cheap model): unsupported claim → regenerate once → fail again → escalate
  → Escalation logic (9 triggers, see below)
      escalate → handoff pack (summary + suggested reply) → Postgres ticket → helpdesk ticket
                 → Slack alert → knowledge-gap record → business-hours-aware customer message
      answer   → cited reply with Sources list
  → Log everything (messages, audit events, tokens, cost, latency) → reply on the same channel
Feedback webhook: thumbs up/down + CSAT → feedback table, gaps logged, CSAT closes the conversation
```

## The agent's tools — and their safety model

| Tool | Type | Behavior |
|---|---|---|
| `lookup_order` | Read, live | Requires order number **and** checkout email. Fetches Shopify/WooCommerce, compares the email in code, returns `verified:false` with zero order details on mismatch. Only status, tracking and ETA are ever returned — never addresses or payment data. |
| `check_return_eligibility` | Read, logic | Deterministic rule engine: window days, excluded categories, final sale, customer damage. |
| `get_business_hours` | Read, logic | Open/closed now + next opening in the company timezone (DST-correct via `Intl`). |
| `create_ticket` | Write, intent-only | Records a ticket request. The workflow persists it after guardrail checks. |
| `escalate_to_human` | Write, intent-only | Records an escalation request with reason/priority. The workflow executes the handoff. |

Write tools return intents instead of writing directly. This is deliberate: if the groundedness checker forces a regeneration, the agent may call tools again — intent-only writes make duplicate tickets impossible, and every external write passes the escalation gate first.

## Escalation triggers (any one escalates)

1. Customer asks for a human (intent or agent tool call)
2. Groundedness check fails twice
3. Top retrieval relevance below `escalation.min_relevance`
4. Knowledge needed but no relevant context found
5. Negative or angry sentiment
6. VIP customer (flagged, or lifetime spend ≥ `vip.min_total_spent`)
7. Legal, safety or payment-dispute keywords → priority `urgent`
8. Same intent repeated ≥ `escalation.repeat_limit` times in the conversation
9. Refund amount above `escalation.refund_limit`, or intent confidence below `escalation.low_intent_confidence`

The handoff includes: conversation summary, a ready-to-send suggested reply, ticket title/tags/priority, full transcript, order data (only if verified), and the AI's unsent draft. The customer message is business-hours aware: inside hours it promises the configured SLA; outside hours it names the next opening. It always says the customer won't need to repeat themselves.

## Setup (20 minutes)

1. **Prerequisites.** Database migrations 001–006 applied; Workflow A imported and at least one knowledge sync completed.
2. **Import.** n8n → Workflows → Import from File → `n8n-workflow-b-support-chat-agent.json`.
3. **Reconnect credentials** (placeholders in the JSON):

   | Credential | Type | Used by |
   |---|---|---|
   | Supabase Postgres (Support Agent) | Postgres | all database nodes (service role; every query filters `client_id`) |
   | OpenAI API (Bearer) | Header Auth | classifier, rewrite, embeddings, groundedness, handoff, summary (HTTP calls) |
   | OpenAI (Support Agent) | OpenAI API | the Agent's Strong Chat Model sub-node |
   | Cohere Rerank (Bearer) | Header Auth | rerank step (optional; disable `retrieval.rerank_enabled` to skip) |
   | Ingestion Webhook Key | Header Auth | `/chat` and `/chat/feedback` webhooks |
   | Twilio (Account SID + Auth Token) | Basic Auth | WhatsApp via Twilio |
   | Meta WhatsApp (Bearer) | Header Auth | WhatsApp via Meta Cloud API |
   | Gmail (Support Inbox) | Gmail OAuth2 | email trigger + replies |
   | Slack (Support Agent) | Slack API | Slack channel + escalation/admin alerts |
   | Telegram Bot (Support) | Telegram API | Telegram channel (trigger ships disabled) |
   | Zendesk / Freshdesk | Basic Auth | helpdesk ticket creation (Zendesk user = `agent@store.com/token`) |
   | Zoho Desk / HubSpot | Header Auth (Bearer) | helpdesk alternatives |
   | Google Sheets / SMTP | OAuth2 / SMTP | ticket fallbacks when no helpdesk is used |

4. **Environment variables** (n8n env): `SUPPORT_AGENT_CLIENT_ID`, plus commerce credentials for the order tool — Shopify: `SHOPIFY_STORE`, `SHOPIFY_ADMIN_TOKEN`; WooCommerce: `COMMERCE_PROVIDER=woocommerce`, `WOOCOMMERCE_URL`, `WOO_CONSUMER_KEY`, `WOO_CONSUMER_SECRET`; Twilio: `TWILIO_ACCOUNT_SID`, `TWILIO_WHATSAPP_FROM`.
5. **Strong model.** The Strong Chat Model sub-node ships with `gpt-4o`. Change the model there if the client uses a different strong model; cheap-model calls read `config.models.cheap` (default `gpt-4o-mini`) so they switch from config alone.
6. **Client config.** Merge into `clients.config` (full schema in Deliverable 8):

   ```json
   {
     "company_name": "Demo Store",
     "tone": "friendly",
     "timezone": "Europe/London",
     "business_hours": { "mon": {"open":"09:00","close":"17:00"}, "tue": {"open":"09:00","close":"17:00"},
       "wed": {"open":"09:00","close":"17:00"}, "thu": {"open":"09:00","close":"17:00"},
       "fri": {"open":"09:00","close":"17:00"} },
     "sla_first_response": "2 business hours",
     "helpdesk": { "provider": "zendesk", "zendesk_subdomain": "yourstore" },
     "commerce": { "provider": "shopify", "shopify_store": "yourstore" },
     "slack_escalation_channel": "#support-escalations",
     "slack_admin_channel": "#support-admin"
   }
   ```

7. **Activate the workflow**, then point channels at it:
   - Web widget → `POST /webhook/chat` (the widget in Deliverable 9 does this)
   - Twilio WhatsApp sender webhook → `POST /webhook/whatsapp`
   - Meta WhatsApp: webhook → `POST /webhook/whatsapp`, verification → `GET /webhook/whatsapp-verify` (set `whatsapp_provider: "meta"` in config)
   - Gmail: the trigger polls the connected inbox every minute
   - Slack: install the Slack app with `app_mention` events pointing at the Slack Trigger

## Webhook contract (web widget)

Request `POST /webhook/chat` (header `x-api-key: <webhook key>`):

```json
{ "client_id": "...", "session_id": "stable-per-visitor-id", "message": "Where is my order?",
  "name": "Sara", "email": "sara@example.com", "language": "en" }
```

Response:

```json
{ "conversation_id": "...", "message_id": "...", "reply": "... [1]\n\nSources:\n[1] Returns Policy — https://...",
  "citations": [{ "marker": 1, "title": "Returns Policy", "url": "https://..." }],
  "language": "en", "decision": "answered", "actions": { "feedback": true, "talk_to_human": true } }
```

The response is streaming-friendly JSON: the widget renders the reply with a typing effect and citation links. True token-by-token streaming needs an SSE proxy in front of n8n; the contract above is what the widget consumes either way.

Feedback `POST /webhook/chat/feedback`: `{ client_id, conversation_id, message_id, rating_type: "thumbs"|"csat", thumbs_value: "up"|"down", csat_value: 1-5, comment }`. A thumbs-down logs a knowledge gap; a CSAT rating closes the conversation.

## Key configuration (defaults shown)

| Key | Default | Meaning |
|---|---|---|
| `models.cheap` / `models.strong` | `gpt-4o-mini` / `gpt-4o` | Cheap = classify/rewrite/groundedness/handoff; strong = agent replies |
| `retrieval.top_k` / `rerank_top` | `20` / `5` | Candidates from hybrid search → chunks given to the agent |
| `retrieval.min_relevance` | `0.35` | Below this, chunks are dropped (rerank score, or vector score without rerank) |
| `retrieval.rerank_enabled` | `true` | Cohere rerank; automatic RRF fallback on error |
| `escalation.refund_limit` | `100` | Refunds above this always go to a human |
| `escalation.repeat_limit` | `3` | Same-intent repeats before escalation |
| `rate_limit.per_minute` / `per_hour` | `10` / `60` | Per-customer message limits |
| `return_policy.window_days` | `30` | Return window used by the eligibility tool |
| `memory_messages` / `summarize_after_messages` | `10` / `16` | Conversation memory window and summarization trigger |
| `max_reply_chars` | `1200` | Hard reply length cap (trimmed at a sentence boundary) |

## Failure behavior (what the customer experiences)

- **Customer message is stored before any LLM call**, so a ticket can always be created from the logged conversation.
- **Retrieval, model or agent failure** → fallback path: ticket created, Slack alert, customer gets a graceful message with a ticket reference. The conversation is never silently dropped.
- **Helpdesk API failure** → the Postgres ticket stands, Slack alert says "helpdesk sync pending", and the customer handoff still completes. Sync the ticket from the Postgres record.
- **Groundedness checker failure** → treated as a failed check: the answer escalates rather than sending an unverified reply.
- **Rerank failure** → falls back to RRF ranking automatically.
- **Unknown client** → Slack admin alert + generic fallback reply.

## Testing

`workflow-b-test-payloads.json` has 10 end-to-end scenarios (cited FAQ, verified/unverified order lookup, injection block, escalation paths, Spanish reply, out-of-scope, follow-up rewrite, feedback/CSAT) with expected behavior and verification SQL. Run scenario 4 (injection) and 3 (wrong email) before any client demo — they are the two trust-critical paths.

## Known limits (stated honestly)

- Token counts for agent replies are estimated (~4 chars/token) because the Agent node does not expose chat-model usage; classifier/rewrite/groundedness/embedding tokens are exact from API usage fields. Cost figures are therefore close estimates, not billing-grade.
- Order lookup covers Shopify and WooCommerce. Other commerce platforms need a small addition to the `lookup_order` tool code.
- Gmail replies send a new message with a `Re:` subject; strict thread continuity depends on Gmail's subject matching.
- Voice notes and images on WhatsApp are normalized as empty text today; the agent asks the customer to type the question. Media understanding is a premium add-on (Deliverable 15).
- This workflow has been validated structurally (JSON, connections including AI sub-nodes, JS syntax) with unit tests for injection/PII/spam detection, citations, business hours, return eligibility, all 9 escalation triggers, and the order-verification tool (mocked Shopify responses). It has not yet been run against live OpenAI/Shopify/helpdesk credentials — that live test is part of client setup and the evaluation phase (Deliverable 12).

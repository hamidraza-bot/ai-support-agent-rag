# Zapier Version — AI Customer Support Agent (RAG)

A Zap-by-Zap build guide plus production code snippets. Zapier has no importable Zap format, so this guide is the deliverable: follow it step by step and you get the same agent behavior on the same Supabase database, with the same prompts (`prompts/`) and the same safety logic (the code snippets reuse the exact functions shipped in the n8n build).

## Where Zapier fits (read first)

Zapier is excellent for **asynchronous channels** — email support, WhatsApp relays, Slack, form submissions — and for clients already standardized on Zapier. Two honest constraints shape this version:

1. **Synchronous widget chat is weak on Zapier.** A Catch Hook Zap cannot return a rich custom JSON reply to the widget mid-conversation the way n8n/Make webhooks can. For the website widget, pair Zapier with Make or n8n for the live chat path, or accept a "we'll reply by email" widget flow. For email/WhatsApp, Zapier's async model is natural.
2. **Task-based pricing.** One chat message ≈ 8–12 Zapier tasks. At volume this costs more than self-hosted n8n; Deliverable 14 models the break-even. Zapier Tables/Storage steps are free-task-friendly for state.

Everything else — safety filtering, verified order lookup, groundedness, escalation, ticket logging, CSAT — works identically because the logic lives in Code by Zapier steps and Supabase RPC calls, not in platform-specific AI nodes.

## Prerequisites

- Supabase project with migrations 001–008 applied; service-role key in a Zapier "Webhooks by Zapier" custom header (never in a Code step's plain text beyond the header field).
- OpenAI API key (used via Webhooks POST actions).
- Zapier plan with Paths and Code by Zapier (Professional+ recommended).
- The `prompts/` library and `config/client-config.json` values at hand.

## Zap 1 — Chat Agent (core)

Trigger: **Webhooks by Zapier → Catch Hook** (widget relay, WhatsApp relay, or email parser posting the normalized payload `{client_id, session_id, message, email, name}`).

| # | Step | Configuration |
|---|---|---|
| 1 | Code by Zapier | `code-snippets/01-safety-filter.js` — inputs: `message`, `default_language`. Outputs `blocked`, `clean_message`, `language`. |
| 2 | Paths | Path A: `blocked = true` → step 2a. Path B: continue. |
| 2a | Webhooks POST (Supabase) | Insert audit row (`audit_log`, event `injection_blocked`) + reply action for your channel with the refusal template from Workflow B. End path. |
| 3 | Webhooks POST (OpenAI) | `POST https://api.openai.com/v1/chat/completions`, model `gpt-4o-mini`, system = `prompts/intent-classifier.md`, user = `clean_message`, `response_format: json_object`. Header: `Authorization: Bearer <key>`. |
| 4 | Code by Zapier | `code-snippets/04-parse-model-output.js` mode `intent`. |
| 5 | Webhooks POST (OpenAI) | Embeddings: `text-embedding-3-small`, input = `clean_message`. |
| 6 | Webhooks POST (Supabase RPC) | `POST {SUPABASE_URL}/rest/v1/rpc/hybrid_search` with `p_client_id`, `p_query_embedding` (step 5 output), `p_query_text`, `p_match_count: 20`, `p_min_similarity: 0.3`. Headers: `apikey` + `Authorization` service key. |
| 7 | Code by Zapier | `code-snippets/06-build-agent-messages.js` — system prompt with config variables filled (copy from `prompts/system-prompt.md`), chunks from step 6. |
| 8 | Webhooks POST (OpenAI) | Strong model (`gpt-4o`), body from step 7 `messages_json`. |
| 9 | Webhooks POST (OpenAI) | Groundedness: cheap model, system = `prompts/groundedness-check.md`, user = context + step 8 reply. Skip via a Filter when intent is `smalltalk`. |
| 10 | Code by Zapier | `04-parse-model-output.js` mode `groundedness`, then mode `reply` for citations (two Code steps or one combined). |
| 11 | Code by Zapier | `code-snippets/02-escalation-decision.js` — feed intent/sentiment/groundedness/relevance/refund/VIP inputs. |
| 12 | Paths | Path A `escalate = true`: helpdesk action (Zendesk/Freshdesk/HubSpot native Zapier actions, or Webhooks POST) + Slack "Send Channel Message" + channel reply with ticket reference. Path B: channel reply with the cited answer. |
| 13 | Webhooks POST (Supabase) | Log conversation + messages (`conversations`, `messages`, `audit_log`) — do this in **both** paths (duplicate the step or use a sub-Zap). |

**Order lookup:** add a Path after step 4 for `intent = order_status`: if `order_number` or `email` is empty, reply asking for both and end. Otherwise Webhooks GET Shopify (`/admin/api/2024-10/orders.json?name=...`) or WooCommerce, then a Code step comparing the order email to the provided email — **only** map order fields into the reply when they match. Never skip the comparison step; it is the security boundary, exactly as in n8n's `lookup_order` tool.

**Returns/hours tools:** `code-snippets/03-tools-returns-hours.js` covers return eligibility and business-hours status deterministically — call it from a Path for `refund_return` intents and pass its `tool_result` into step 7's context.

## Zap 2 — Knowledge Ingestion

Trigger: **Schedule by Zapier** (daily) or Catch Hook (run-now).

1. Google Drive "Find Files" (folder) or Notion search — one Zap per source is cleanest.
2. Formatter / Drive download → plain text (Docs export as text; PDFs need a conversion step — use a PDF-to-text app or pre-extract; Zapier has no native PDF text extraction).
3. Code by Zapier: `code-snippets/05-chunk-text.js` → one output item per chunk.
4. **Looping by Zapier** over chunks → Webhooks POST embeddings → Webhooks POST Supabase `chunks` upsert (`on_conflict=document_id,chunk_index`).
5. Upsert the `documents` row first (content hash from a Code step) so unchanged files can be skipped by a Filter comparing hashes.

Chunking note: the snippet is heading-aware with the same 650/800/80 token shape as n8n, so retrieval quality carries over. For large libraries, Zapier task volume grows fast — the hybrid pattern (n8n Workflow A for ingestion, Zapier for chat) is fully supported since the database is shared.

## Zap 3 — Feedback & CSAT

Trigger: Catch Hook (widget posts here directly).
1. Filter: `rating_type` is `thumbs` or `csat`.
2. Webhooks POST Supabase `feedback` insert (+ `conversations` CSAT update for csat).
3. Paths: `thumbs_value = down` → Webhooks POST `unanswered_questions` upsert (knowledge gap), mirroring Workflow B.

## Zap 4 — Daily Analytics Digest

Trigger: Schedule by Zapier (daily 08:00).
1. Webhooks GET Supabase views `v_daily_metrics`, `v_message_performance`, `v_knowledge_gaps` (REST, service key).
2. Webhooks POST OpenAI insights (`prompts/analytics-insights.md`).
3. Slack channel message + optional Gmail send with the KPI summary; Webhooks POST `reports` insert.

## Error handling

- Add a **Filter + Slack alert** path pattern: after each Webhooks POST to OpenAI/Supabase, the Zap continues only on 2xx; configure Zapier's error notifications and a "Zap error → Slack" Zap (Zapier Manager trigger) so failures page a human.
- On any model/RPC failure, the customer must still get a reply: structure Zap 1 so the escalation path is the default when parse steps return empty (the snippets already fall back to safe defaults: intent `faq` at 0.3 confidence → low-confidence escalation).

## Testing

Use `zapier-test-payloads.json` against Zap 1's Catch Hook: cited FAQ answer, order verification flow, injection refusal, angry human request escalation, Spanish return question. Verify Supabase rows after each. Run the snippet unit tests first if you edit code (`node` + the test harness pattern in the repo's hidden tests is not shipped; the snippets are plain functions of `inputData`).

## Known limits (stated honestly)

- No synchronous rich widget replies (see "Where Zapier fits").
- No native rerank step; `hybrid_search` RRF order is used (add a Cohere Webhooks POST + Code re-sort if needed).
- Knowledge-gap learning (Workflow C equivalent) is a scheduled Zap + Slack approval via a second Catch Hook Zap; the signed-link flow from n8n maps to two hook URLs with a shared secret checked in a Code step.
- This guide and snippets are validated (snippet unit tests 15/15, payloads match the n8n contracts) but **not yet run in a live Zapier account** — field mapping in the Zapier editor is a first-import task.

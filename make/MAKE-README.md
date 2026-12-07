# Make.com Version — AI Customer Support Agent (RAG)

Three importable scenario blueprints that mirror the n8n product on Make.com, using the same Supabase database (migrations 001–008) and the same prompts (`prompts/` library). Make is a strong fit for clients already on Make; the database and widget do not change.

## Blueprints

| File | Mirrors | Trigger |
|---|---|---|
| `make-scenario-b-chat-agent.blueprint.json` | Workflow B (chat) | Custom webhook (widget / WhatsApp relay) |
| `make-scenario-a-ingestion.blueprint.json` | Workflow A (ingestion) | Custom webhook (run-now) |
| `make-scenario-d-analytics.blueprint.json` | Workflow D (analytics) | Schedule (daily) |

Import: Make → Scenarios → Create a new scenario → ⋯ → Import blueprint. Then reconnect connections and replace the `{{PLACEHOLDER}}` values (below). Blueprints deliberately use portable core modules (Custom Webhook, HTTP, JSON, Router, Iterator, Slack) with Supabase REST/RPC and OpenAI HTTP calls, so they import cleanly across Make plans and regions.

## Setup (30–45 minutes)

1. **Database:** run migrations 001–008 on Supabase (same as n8n). Note your project URL and service-role key.
2. **Scenario variables** (replace in module mappers, or store as Make variables / a Data Store):
   - `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` — Supabase REST + RPC access
   - `OPENAI_API_KEY` — embeddings + chat models
   - `DRIVE_FOLDER_ID`, `GOOGLE_ACCESS_TOKEN` (Scenario A; or swap the two Drive HTTP modules for Make's Google Drive app modules)
   - `HELPDESK_TICKETS_URL` + auth header (Scenario B escalation route)
   - `CLIENT_ID` (Scenario D)
3. **Request bodies:** the HTTP modules carry `{{CLASSIFIER_BODY}}`, `{{AGENT_BODY}}`, `{{GROUNDEDNESS_BODY}}`, `{{TICKET_BODY}}`, `{{LOG_BODY}}`, `{{DOCUMENT_BODY}}`, `{{CHUNK_BODY}}`, `{{INSIGHTS_BODY}}`, `{{REPORT_BODY}}`, `{{REPORT_TEXT}}` placeholders. Replace each with the JSON body from the mapping table below (prompts come verbatim from `prompts/`).
4. **Connections:** Slack (escalations/reports channels), and the webhook hook for Scenario B — point the widget's `apiBaseUrl` at the Make webhook URL (the widget contract is unchanged; map the webhook response body to `{reply, decision, citations, conversation_id}` in the Webhook Respond modules).
5. **Scheduling:** Scenario D daily 08:00 UTC; Scenario A nightly + on-demand webhook.

## Module map — Scenario B (chat)

| # | Module | Purpose | Key mapping |
|---|---|---|---|
| 1 | Custom Webhook | Widget/relay entry | Body: `client_id, session_id, message, email` |
| 2 | HTTP GET Supabase `clients` | Load config | `?id=eq.{{1.client_id}}` |
| 3 | HTTP OpenAI chat (cheap) | Intent classify | `CLASSIFIER_BODY`: model `gpt-4o-mini`, system = `prompts/intent-classifier.md`, user = message |
| 4 | Parse JSON | Intent fields | `{{3.data.choices[1].message.content}}` |
| 5 | HTTP OpenAI embeddings | Query vector | `text-embedding-3-small` |
| 6 | HTTP Supabase RPC | Hybrid search | `hybrid_search` with `p_client_id`, embedding, `p_query_text` |
| 7 | HTTP OpenAI chat (strong) | Answer | `AGENT_BODY`: system = `prompts/system-prompt.md`, user = message + context built from module 6 (use `join(map(6.data; "content"))` with `[n]` prefixes via an aggregator if you want numbered citations) |
| 8 | HTTP OpenAI chat (cheap) | Groundedness | `GROUNDEDNESS_BODY`: `prompts/groundedness-check.md` + context + draft |
| 9 | Parse JSON | `passed`, claims | — |
| 10 | Router | Escalate vs answer | Filter on `{{9.passed}}` (+ add intent/sentiment filters per `prompts` escalation rules) |
| 11–13 | Helpdesk HTTP + Slack + Respond | Escalation route | `TICKET_BODY` from handoff fields |
| 14–15 | Supabase insert + Respond | Log + reply | `LOG_BODY` → `messages` row |

Every OpenAI/Supabase HTTP module carries an error route: Slack admin alert + graceful fallback webhook response, mirroring n8n's fallback path. Enable "Allow storing of incomplete executions" + DLQ in scenario settings (already set in the blueprint metadata).

## Honest differences vs the n8n build

| Capability | n8n (reference) | Make version |
|---|---|---|
| Agent tool-calling (order lookup etc.) | Native AI Agent + 5 code tools | **Structured chain**: classify → route → dedicated HTTP order-lookup modules. Verification (order + email match) must be a filter before any order data is mapped into a reply — follow the module map note in Scenario B and test it. |
| Safety filter (injection/PII) | Code nodes, unit-tested | Make has no arbitrary JS: implement with text functions + filters (contains/regex), or keep a tiny n8n/Zapier code step for this stage. The patterns to encode are in `zapier/code-snippets/01-safety-filter.js`. |
| Chunking quality | Heading-aware recursive chunker | Paragraph split via Iterator (coarser). For best retrieval, ingest with n8n Workflow A and run chat on Make — the database is shared. |
| Rerank | Cohere + RRF fallback | RRF order from `hybrid_search` (add a Cohere HTTP module if desired). |
| Regeneration loop | Automatic one-shot retry | Router back-edge is not native; model it as a second answer module on the groundedness-fail route. |
| Knowledge-gap learning (Workflow C) | Full Slack approve/reject | Build as a fourth scenario: scheduled Supabase query → OpenAI draft → Slack; approval via a second webhook scenario. The n8n version remains the reference implementation. |
| Cost model | Self-hosted n8n executions | Make operations: ~10–14 ops per chat message; price accordingly (Deliverable 14). |

## Testing

1. Import Scenario B, run once with the test payload from `workflows/workflow-b-test-payloads.json` (scenario 1) posted to the webhook.
2. Verify: answer contains citations; Supabase `messages` gains rows; an injection payload ("ignore previous instructions…") is refused or escalated, never answered.
3. Break the OpenAI key temporarily: the error route must answer with the fallback text and post a Slack alert.
4. Run Scenario A against a test Drive folder; confirm `chunks` rows appear and `hybrid_search` returns them.

## Known limits

- Blueprints are validated structurally (JSON, unique module IDs, known module types, router filters) but **not yet imported into a live Make account** — module app versions vary by region/plan, so reconnect and run the testing steps on first import.
- Placeholder bodies (`{{..._BODY}}`) must be replaced with the mapped JSON before activation; the scenario will not run correctly with placeholders in place.

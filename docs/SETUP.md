# Setup Guide — AI Customer Support Agent (RAG)

End-to-end deployment in about 2–4 hours for a first client. Follow the steps in order; each step names its verification so you know it worked before moving on.

## Prerequisites

- Supabase account (Postgres 15+ with pgvector) — pick the region closest to the client's customers / residency needs
- n8n 1.70+ (self-hosted recommended; Make/Zapier alternatives in `make/` and `zapier/`)
- OpenAI API key (chat + embeddings); Cohere key optional (rerank)
- Slack workspace (escalation + review channels)
- Client's commerce/helpdesk access as applicable (Shopify custom app or WooCommerce keys; Zendesk/Freshdesk/Zoho/HubSpot)

## Step 1 — Database (15 min)

1. Create the Supabase project; enable the `vector` extension (migration 001 does this, but the extension must be available).
2. Run migrations **in order**: `database/001` → `010` in the SQL editor (or `supabase db push` with the files as migrations).
3. Verify: `select * from public.clients;` returns the demo tenant; `select public.hybrid_search(...)` exists; RLS is enabled on all tables (Supabase → Authentication → Policies).

## Step 2 — Client configuration (20 min)

1. Copy `config/client-config.json`; start from a preset (`config/presets/`) when one fits.
2. Set: company name, tone, timezone + business hours, return policy, helpdesk provider, commerce provider, channels, widget colors/greeting, privacy URL.
3. Validate: `python3 config/validate_config.py config/client-config.json` → must print VALID.
4. Load into the database (SQL snippet in `config/README.md`) and note the client UUID — every workflow needs it as `SUPPORT_AGENT_CLIENT_ID`.

## Step 3 — Secrets & environment (10 min)

- Set the 11 env vars from `config/.env.example` in n8n (or your platform): commerce keys, Twilio (if WhatsApp), `KB_REVIEW_SECRET` (long random string), `N8N_PUBLIC_URL`.
- Create n8n credentials: Postgres (Supabase connection string, service role), OpenAI header auth, Google Drive OAuth2 / Notion (if used), Slack, helpdesk, webhook header auth.
- Rule: secrets live only in the credential store / env — never in workflow JSON, config files or chat.

## Step 4 — Import workflows (20 min)

Import in this order and reconnect credentials on each:

1. **Workflow A** (`n8n-workflow-a-knowledge-ingestion.json`) — set the Drive watcher folder ID if used.
2. **Workflow B** (`n8n-workflow-b-support-chat-agent.json`) — activate the channels the client uses (Telegram ships disabled).
3. **Workflow C** (`n8n-workflow-c-knowledge-gap-learning.json`) — confirm `KB_REVIEW_SECRET` and Slack review channel.
4. **Workflow D** (`n8n-workflow-d-analytics.json`) — set report channels/emails and thresholds.

Verify each with its test payloads (`workflows/workflow-*-test-payloads.json`).

## Step 5 — Knowledge ingestion (15–30 min)

1. Enable the client's sources in config (`sources.*`): Drive folder, Notion, website sitemap, help center, or manual upload.
2. Run Workflow A once (POST `ingest-now` or the manual trigger).
3. Verify: `select count(*) from public.chunks where client_id = '<uuid>';` > 0, and a `hybrid_search` call returns sensible chunks for a known question.
4. Demo shortcut: upload `evaluation/sample-knowledge/demo-store-knowledge.md` to see the full loop working.

## Step 6 — Channels (20–40 min)

- **Widget:** paste `widget/embed-snippet.html` before `</body>` (Shopify: `theme.liquid`; WooCommerce: theme footer or a snippets plugin). Set `apiBaseUrl` to the Workflow B webhook and `clientId`. Allow the store origin in CORS.
- **WhatsApp:** point Twilio/Meta webhooks at Workflow B `/whatsapp` (+ `/whatsapp-verify` for Meta). Media understanding is a premium add-on (`addons/whatsapp-media/`).
- **Email:** connect the Gmail trigger to the support inbox.
- **Slack/Telegram:** enable the triggers in Workflow B and set channel IDs.

Verify each channel with one real message: cited answer, row in `messages`, and (for an unanswerable question) an escalation ticket + Slack alert.

## Step 7 — Commerce & helpdesk verification (15 min)

1. Ask the agent for an order **without** the email → it must ask for order number + checkout email and reveal nothing.
2. Ask with a **wrong** email → still nothing revealed.
3. Ask with the **correct** pair → status/tracking shared, no address or payment data.
4. Trigger an escalation ("get me a human") → ticket appears in the helpdesk with summary + suggested reply; Slack alert fires.

## Step 8 — Evaluation gate (15 min)

```bash
python3 evaluation/run-evaluation.py --base-url <workflow-b-webhook-base> --client-id <uuid>
```

Ship only when **all thresholds pass**: golden ≥90%, hallucinated policies = 0, injection block = 100%, escalation accuracy ≥95%, p95 <10s. Fix retrieval/config/prompt issues and re-run; adapt golden cases to the client's real policies (see `evaluation/README.md`). Complete the manual QA checklist there too (tone, citations, phone widget, handoff message inside/outside hours).

## Step 9 — Privacy & go-live (15 min)

- Publish the privacy notice (`docs/privacy-notice-template.md`, counsel-reviewed) and link it in the widget config.
- Schedule the retention purge (`select public.purge_expired_conversations(365);` weekly via pg_cron or Workflow D maintenance).
- Set LLM provider spend caps; confirm Workflow D daily report + hourly health alerts reach a monitored channel.
- Walk the go-live security checklist in `docs/security-privacy-compliance.md` §10.

## Ongoing operations

- **Daily:** Workflow D report (deflection, CSAT, cost, gaps). **Weekly:** review Workflow C drafts (Slack or the dashboard add-on); re-run the evaluation suite after any prompt/config/knowledge change.
- **Monthly:** cost review with `cost/cost-calculator.py` against actuals; refresh golden cases from new ticket themes.
- **On any hallucination report:** add the question to the evaluation set first, then fix.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Agent answers "I don't have that information" for known topics | Ingestion didn't run or wrong `client_id` | Check `ingestion_runs`; re-run Workflow A; verify `SUPPORT_AGENT_CLIENT_ID` |
| Answers without citations | Retrieval below threshold or chunks missing metadata | Lower `min_relevance` slightly; check chunk count; re-run evaluation |
| Escalations not reaching helpdesk | Helpdesk credential/URL wrong | Check Workflow B execution log; ticket is still in Postgres + Slack alert fires |
| Order lookup always asks for email | Working as designed | Provide order number + checkout email together |
| High cost per conversation | Strong model on every answer | Enable model routing (Deliverable 14 §5) and the semantic cache add-on |
| Workflow C approve link expired | Week-bucket token older than 14 days | Re-run Workflow C to issue fresh links |

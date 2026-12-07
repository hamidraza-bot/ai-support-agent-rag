# AI Customer Support Agent (RAG)

**A production-ready AI support agent that answers only from your knowledge — with citations — looks up live orders securely, escalates to humans with full context, and learns from every unanswered question.**

Built for e-commerce (Shopify / WooCommerce) and SaaS teams that want 24/7 support in the customer's language without hallucinated policies. Runs on **n8n** (reference), **Make.com**, or **Zapier** over one shared Supabase/pgvector database. Client-configurable through a single config file — no code changes per client.

![n8n](https://img.shields.io/badge/n8n-1.70%2B-EA4B71) ![Supabase](https://img.shields.io/badge/Supabase-Postgres%2015%2B-3ECF8E) ![pgvector](https://img.shields.io/badge/pgvector-HNSW-336791) ![OpenAI](https://img.shields.io/badge/OpenAI-gpt--4o%20%2F%20gpt--4o--mini-412991) ![License](https://img.shields.io/badge/license-MIT-blue)

## Why this agent is different

- **Grounded or silent.** Every answer is generated only from retrieved knowledge chunks and verified tool results, with `[n]` citations. A separate groundedness checker verifies each claim; if it fails twice, the customer gets a human — never a guess.
- **Order data stays private.** Order lookup requires the order number **and** the checkout email, compared in code. A mismatch returns nothing. The agent never processes payments or refunds directly.
- **Injection-hardened.** Heuristic injection scoring (including base64-hidden instructions), PII redaction, spam filtering and rate limiting run before any LLM call. Retrieved text is always treated as data.
- **It learns.** Unanswered questions cluster into FAQ drafts with `[VERIFY:]` markers; a human approves in Slack or the dashboard and the knowledge base updates instantly.
- **Measured, not promised.** A 104-case evaluation suite gates every change: ≥90% golden accuracy, **0** hallucinated policies, **100%** injection block rate, ≥95% correct escalations, p95 latency <10s.

## Architecture

```mermaid
flowchart LR
    subgraph Channels
        W[Web widget]
        WA[WhatsApp]
        EM[Email]
        SL[Slack]
        TG[Telegram]
    end
    subgraph Agent["Workflow B — Support Chat Agent (133 nodes)"]
        N[Normalize + safety/PII filter] --> I[Intent + sentiment]
        I --> R[Query rewrite] --> H[Hybrid search + rerank]
        H --> A[AI Agent + 5 tools]
        A --> G[Groundedness gate]
        G -->|pass| ANS[Cited answer]
        G -->|fail x2| ESC[Escalation + ticket]
    end
    subgraph Knowledge["Workflow A — Ingestion"]
        SRC[Drive / Notion / Website / Help center / Upload] --> CH[Chunk + embed] --> DB[(Supabase pgvector)]
    end
    W & WA & EM & SL & TG --> N
    H <--> DB
    A -->|verified lookup| SHOP[Shopify / WooCommerce]
    ESC --> HD[Zendesk / Freshdesk / Zoho / HubSpot / Sheets / Email]
    DB --> C[Workflow C — knowledge-gap learning]
    DB --> D[Workflow D — analytics + health checks]
```

Full design rationale, latency budget and failure modes: [`docs/architecture.md`](docs/architecture.md).

## What's inside

| Area | Contents |
|---|---|
| `database/` | 10 Supabase migrations: multi-tenant schema, pgvector HNSW + full-text hybrid search (RRF), RLS, analytics views, DSAR/erasure/retention functions, semantic cache. Pinecone alternative documented. |
| `workflows/` | n8n 1.70+ workflows: **A** knowledge ingestion (109 nodes), **B** support chat agent (133 nodes, AI Agent + 5 tools), **C** human-in-the-loop learning (58 nodes), **D** analytics (44 nodes) — each with README + test payloads. |
| `prompts/` | Versioned prompt library (system prompt with 3 tone variants, classifier, groundedness, escalation, FAQ drafting, CSAT in 6 languages) extracted verbatim from the shipped workflows. |
| `config/` | One-file client configuration: `client-config.json` (44 keys) + JSON Schema + Shopify/WooCommerce/SaaS presets + validator + env/credentials checklist. |
| `widget/` | Zero-dependency embeddable chat widget: cited answers, sources, thumbs + CSAT, escalation banner, mock demo. Shopify/WooCommerce install guides included. |
| `make/` · `zapier/` | Make.com blueprints (A/B/D) and a Zapier build guide with tested code snippets — same database, same prompts, same safety logic. |
| `evaluation/` | 50 golden Q&A + 54 adversarial cases (injection, out-of-scope, unanswerable, angry, multilingual, PII, order-privacy) with an automated scorer and hard pass/fail thresholds. |
| `addons/` | Premium add-ons: admin dashboard, voice channel (Twilio), streaming SSE proxy, WhatsApp media understanding, semantic answer cache, embedding-based gap clustering, proactive order notifications. |
| `docs/` | Architecture, security/privacy/GDPR-CCPA pack, privacy-notice template, cost & performance model, premium add-on catalog, setup guide. |
| `cost/` | Cost calculator: ≈ **$0.015/message, ~$0.06/conversation** LLM cost; platform comparison to 10,000 conversations/month. |
| `sales/` | Client-delivery kit: pricing tiers, one-pager, demo script, proposal template, objection handling, onboarding checklist, outreach templates, launch post. |

## Live demo

**Try it live: https://ai-support-agent-mocha.vercel.app** — landing page with a working demo chat (cited answers, verified order lookup, injection blocking, human escalation). Source in `vercel-app/`; full AI answers activate with an `OPENAI_API_KEY` env var on Vercel.

## Quickstart

1. **Database** — create a Supabase project (Postgres 15+, pgvector) and run `database/001` → `010` in order. Seed includes a demo tenant.
2. **Configure** — copy `config/client-config.json`, set your company, tone, hours, policies and channels; load it into the `clients` table (snippet in `config/README.md`). Run `python3 config/validate_config.py`.
3. **Import workflows** — import A, B, C, D into n8n 1.70+, reconnect credentials (OpenAI, Postgres, Slack, helpdesk, commerce), set env vars from `config/.env.example`.
4. **Ingest knowledge** — point Workflow A at your Drive/Notion/website/help center (or upload `evaluation/sample-knowledge/` for a demo), run it once.
5. **Go live safely** — embed the widget (`widget/embed-snippet.html`), then run the gate: `python3 evaluation/run-evaluation.py --base-url <your-webhook>`. Ship only when every threshold passes.

Step-by-step deployment, channel setup and the go-live checklist: [`docs/SETUP.md`](docs/SETUP.md).

## Safety model (summary)

- Safety filter (injection/PII/spam) before any LLM call; blocked attempts logged, never answered.
- Answers only from retrieved chunks + verified tools, with citations; groundedness check with one regeneration, then human escalation.
- Nine escalation triggers (human request, low retrieval, anger, VIP, legal/safety/payment, repeats, high refunds, low confidence, groundedness failure).
- Every conversation logged as a ticket with retrieval scores, tool calls, cost and latency in an append-only audit trail.
- Fallbacks everywhere: if the LLM, vector DB or helpdesk is down, the customer still gets a graceful reply and a ticket is still created.
- GDPR/CCPA tooling built in: DSAR export, erasure, anonymization and scheduled retention purges (migrations 004/009).

Details: [`docs/security-privacy-compliance.md`](docs/security-privacy-compliance.md).

## Cost snapshot

| Volume | LLM | All-in (self-hosted n8n) | Per conversation |
|---:|---:|---:|---:|
| 500 conv/mo | $30 | $75 | $0.15 |
| 2,000 conv/mo | $121 | $166 | $0.08 |
| 10,000 conv/mo | $605 | $650 | $0.07 |

Model, assumptions and ROI math (deflection is measured after launch, never guaranteed): [`docs/cost-performance-model.md`](docs/cost-performance-model.md).

## Honest status

- All workflows, SQL, prompts, widget, add-ons and the evaluation suite are built and validated offline: SQL parsed under the Postgres grammar, workflow structure + every embedded JS snippet checked, 100+ unit/integration tests passing across the repo, evaluation scorer self-tested in both directions (perfect agent passes 104/104; a hallucinating agent fails 104/104).
- Live verification (real n8n import, Supabase run, OpenAI/Shopify/helpdesk credentials) happens at client setup — the evaluation suite is the acceptance gate for that step. Deflection, latency and CSAT figures in the docs are evaluation targets and planning assumptions, not guarantees.

## Author

Built by **Hamid Raza** — AI Automation Engineer (n8n · AI Agents · RAG Chatbots).

- Fiverr: [hamidraza462](https://www.fiverr.com/hamidraza462)
- LinkedIn: [hamid-raza](https://www.linkedin.com/in/hamid-raza-b4338938a)
- More automation templates: [n8n-ai-automation-templates](https://github.com/hamidraza-bot/n8n-ai-automation-templates) · [AI Lead Qualification Agent](https://github.com/hamidraza-bot/ai-lead-qualification-agent)

## License

MIT — see [`LICENSE`](LICENSE). Client deployments typically pair this with a setup + support agreement; the code itself is yours to run.

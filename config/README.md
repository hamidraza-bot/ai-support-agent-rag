# Configuration System

One file configures the whole product per client: `client-config.json`. No code changes per client — the workflows read this config from the `clients.config` JSONB column on every run and merge it over built-in defaults.

## Files

| File | Purpose |
|---|---|
| `client-config.json` | Complete example config (Demo Store). Copy, edit, load. |
| `client-config.schema.json` | JSON Schema (draft 2020-12) for editors and CI validation. |
| `presets/ecommerce-shopify.json` | Partial override for Shopify + Zendesk stores. |
| `presets/ecommerce-woocommerce.json` | Partial override for WooCommerce + Freshdesk stores. |
| `presets/saas.json` | Partial override for SaaS + HubSpot (no order lookup). |
| `.env.example` | Environment variables + credentials checklist. |
| `validate_config.py` | Stdlib validator: structure, cross-field rules, workflow coverage. |

## How config flows

```
client-config.json ──load──> clients.config (JSONB in Supabase)
                                  │
        ┌─────────────┬───────────┼─────────────┬─────────────┐
   Workflow A    Workflow B   Workflow C    Workflow D    Widget (D9)
   sources,      tone, models, gap_review,   analytics,    colors,
   chunking      retrieval,    review chan.  thresholds,   greeting,
                 escalation,                 report emails sources
                 helpdesk
```

Each workflow merges `clients.config` over its own defaults (shallow merge, with nested merge for `models`, `retrieval`, `escalation`, `helpdesk`, `commerce`, `business_hours`, `sources`, etc.). Consequences:

- A config with only `company_name` behaves exactly like the shipped defaults.
- Deleting a key is safe; it falls back to the default.
- Presets are partial: merge a preset over the defaults, then apply client edits on top.

Load or update a client's config with:

```sql
update public.clients
set config = '<paste client-config.json contents>'::jsonb
where slug = 'demo-store';
```

## Secrets policy

**No secrets in config.** API keys and tokens live in n8n credentials or environment variables (see `.env.example`). Config holds only non-secret choices: names, channels, thresholds, provider selections, public URLs. The one identifier that looks secret-adjacent — `KB_REVIEW_SECRET` — is an env var, never a config key.

## Key reference (grouped)

### Identity & voice
- `company_name` — used in prompts, Slack messages, reports. **Required.**
- `tone` — `friendly` | `professional` | `concise` (see `prompts/system-prompt.md` variants).
- `default_language`, `languages` — ISO codes the agent is tuned for; detection still handles others.
- `allowed_topics` / `forbidden_topics` — scope guardrails injected into the system prompt.
- `brand_do_and_dont` — free-text brand rules appended to the system prompt.
- `policies_summary` — optional short policy text for prompt context.

### Hours & service promises
- `timezone` — IANA name; all business-hours math uses it.
- `business_hours` — `mon`..`sun` → `{open, close}` HH:MM; missing day = closed. Overnight hours are not supported in v1.
- `sla_first_response` — human-readable promise quoted in handoff messages (e.g. "2 business hours").

### Models & cost accounting
- `models.cheap` / `models.strong` / `models.embedding` — chat + embedding models. Embedding must be 1536-dim (`text-embedding-3-small`) for the shipped schema.
- `prices_per_1m_tokens_usd` — per-model prices used for cost logging; update when provider pricing changes (Deliverable 14 models the economics).

### Knowledge ingestion (Workflow A)
- `sources.google_drive` `{enabled, folder_id}` — Drive folder watched + synced.
- `sources.notion` `{enabled}` — workspace search sync.
- `sources.website` `{enabled, sitemap_url, max_pages, exclude_patterns}`.
- `sources.help_center` `{enabled, provider: zendesk|shopify, zendesk_subdomain, shopify_store}`.
- `sources.upload` `{enabled}` — manual upload webhook.
- `chunk_target_tokens` 650 · `chunk_max_tokens` 800 · `chunk_overlap_tokens` 80 — chunking shape; changing these re-chunks on next sync (hash changes).
- `embedding_batch_size` 100 · `embedding_max_retries` 5.

### Retrieval & answering (Workflow B)
- `retrieval.top_k` 20 candidates · `rerank_top` 5 kept · `min_similarity` 0.3 vector floor · `min_relevance` 0.35 post-rerank floor · `rerank_enabled` · `multi_query`.
- `max_reply_chars` 1200 · `memory_messages` 10 verbatim turns · `summarize_after_messages` 16.
- `rate_limit.per_minute` 10 · `per_hour` 60 (per customer identity).

### Escalation & commerce
- `escalation.min_relevance` 0.35 · `low_intent_confidence` 0.55 · `refund_limit` 100 (store currency) · `repeat_limit` 3 · `escalate_on_negative` true.
- `return_policy.window_days` 30 · `excluded_categories` · `refund_method` · `restocking_fee_percent`.
- `vip.min_total_spent` 500 — customers at/above this always escalate.
- `commerce.provider` `shopify|woocommerce|none` + store identifiers (tokens stay in env).
- `helpdesk.provider` `zendesk|freshdesk|zoho|hubspot|sheets|email` + provider identifiers + `support_email`.
- `whatsapp_provider` `twilio|meta` · `email_provider` `gmail`.

### Slack & review (Workflows B/C/D)
- `slack_escalation_channel` · `slack_admin_channel` · `slack_summary_channel` · `slack_review_channel` · `slack_reports_channel`.
- `public_base_url` — optional override for review-link base (default: `N8N_PUBLIC_URL` env).
- `gap_review.min_occurrences` 2 · `max_clusters_per_run` 10 · `stale_days` 90 · `cluster_similarity` 0.5.

### Analytics (Workflow D)
- `analytics.deflection_target` 0.6 · `p95_latency_max_ms` 10000 · `csat_min` 4.0 · `cost_per_conversation_max` 0.5 · `fallback_rate_max` 0.02 · `stale_doc_days` 90 · `health_fallback_rate_max` 0.05 · `health_p95_max_ms` 15000.
- `report_emails` — HTML report recipients. `sheets_export_enabled` — append KPIs to Google Sheets.

### Widget (Deliverable 9)
- `widget.enabled` · `primary_color` (#rrggbb) · `position` · `greeting` · `launcher_label` · `show_sources` · `csat_enabled` · `privacy_url`.

## Tuning guidance

- **Too many escalations?** Check Workflow D's escalation reasons first. If `low_retrieval_score` dominates, the fix is knowledge (Workflow C gaps), not thresholds. If `low_intent_confidence` dominates, lower it toward 0.45.
- **Wrong answers slipping through?** Raise `retrieval.min_relevance` toward 0.45 and confirm groundedness failures appear in the audit log; deflection will dip — that trade is correct.
- **Cost too high?** `retrieval.top_k` and `memory_messages` drive prompt size. `rerank_enabled: false` removes the Cohere call (RRF fallback) at some precision cost.
- **Change one knob at a time** and read the next daily report. Config changes apply on the next workflow execution — no redeploy.

## Validating

```bash
python3 config/validate_config.py            # validates config/client-config.json
python3 config/validate_config.py my.json    # validates another file
```

The validator also scans the workflow JSONs and fails if a config key or env var they reference is missing here — run it after editing workflows or config so the two never drift. Editors with JSON Schema support can point at `client-config.schema.json` for inline hints.

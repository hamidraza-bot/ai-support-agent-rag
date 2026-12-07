# Workflow D — Analytics & Reports (n8n)

**File:** `n8n-workflow-d-analytics.json`  
**Targets:** n8n 1.70+ · Supabase Postgres 15+ (migrations 001–008 applied)  
**Nodes:** 44 · **Connections:** 44

Workflow D turns the agent's logs into decisions: daily and weekly KPI reports in Slack and email, threshold alerts when quality slips, and an hourly health check that catches provider outages before customers do.

## How it works

```
Daily 08:00 UTC · Weekly Mon 09:00 UTC · POST /analytics/run (manual, custom period)
  → Fetch metrics for the period + the previous period (analytics views from migration 006)
  → Compute KPIs: conversations, deflection rate, CSAT + response rate, thumbs-up rate,
    p50/p95 latency, cost + cost per conversation, top intents, escalation reasons,
    top knowledge gaps, stale documents, cost by model — each with previous-period deltas
  → Threshold alerts (deflection, latency, CSAT, cost, fallback rate, stale docs, gap backlog)
  → LLM insights: factual summary + 3 recommendations (numbers only from the KPI JSON;
    template fallback if the model call fails)
  → Store the full report in the `reports` table
  → Slack report → optional HTML email → optional Google Sheets row
Hourly health check
  → Last-hour fallbacks, p95 latency, pending ingestion errors, last ingestion run
  → Slack admin alert only when a threshold breaches (silent when healthy)
```

**Metric definitions are fixed in migration 006** so every report agrees: a conversation is *deflected* when it reached resolved/closed with no escalation; deflection rate = deflected ÷ (deflected + escalated). Latency percentiles are computed over the raw messages in the period (true p50/p95, not averaged daily values).

## Setup (10 minutes)

1. **Migration.** Run `database/008_workflows_c_d.sql` (creates the `reports` table).
2. **Import** the JSON in n8n.
3. **Credentials:** Supabase Postgres, OpenAI Bearer (insights), Slack, Gmail (email reports), Google Sheets (optional export), webhook key for manual runs.
4. **Environment:** `SUPPORT_AGENT_CLIENT_ID`.
5. **Config** (in `clients.config`, all optional):

   ```json
   {
     "slack_reports_channel": "#support-reports",
     "report_emails": ["owner@store.com", "support-lead@store.com"],
     "sheets_export_enabled": false,
     "analytics": {
       "deflection_target": 0.6,
       "p95_latency_max_ms": 10000,
       "csat_min": 4.0,
       "cost_per_conversation_max": 0.5,
       "fallback_rate_max": 0.02,
       "stale_doc_days": 90
     }
   }
   ```

   For Sheets export, set `sheets_export_enabled: true` and replace `REPLACE_REPORTS_SHEET_ID` in the Append Report Row node (sheet tab named `Reports` with headers: report_id, report_type, period_start, period_end, conversations, deflection_rate, avg_csat, p95_latency_ms, total_cost_usd, cost_per_conversation_usd).
6. **Activate.** Daily/weekly schedules run in UTC — adjust the cron expressions if the client wants local-time delivery.

## Manual runs

`POST /webhook/analytics/run` with the webhook key:

```json
{ "client_id": "...", "period_days": 30 }
```

or an explicit range `{ "period_start": "2026-11-01", "period_end": "2026-11-30" }`. The response returns the stored `report_id` and alert count; the report itself lands in Slack/email as usual.

## Reading the report

- **Deflection rate** is the headline ROI number, but read it with CSAT: deflection bought with bad answers shows up as falling CSAT and rising thumbs-down.
- **Cost per conversation** blends cheap/strong/embedding spend. A rising trend usually means longer conversations or more regenerations — check escalation reasons.
- **Top knowledge gaps** feed Workflow C: every gap in the report should already have a draft in the review queue.
- **Stale documents** are pages Workflow A has not re-synced in `stale_doc_days` — either the source stopped changing or the sync broke; the hourly health check distinguishes the two.

## Alert reference

| Alert | Default threshold | Level |
|---|---|---|
| Deflection below target | < 60% | warn |
| p95 latency over budget | > 10,000 ms | warn |
| CSAT below floor (≥5 responses) | < 4.0 | warn |
| Cost per conversation over budget | > $0.50 | warn |
| Fallback rate over limit | > 2% of assistant messages | critical |
| Stale documents | any > 90 days | info |
| Knowledge-gap backlog | ≥ 10 open gaps | info |
| Health: hourly fallback rate | > 5% (≥10 messages) | Slack admin |
| Health: hourly p95 | > 15,000 ms | Slack admin |
| Health: ingestion | ≥5 pending errors, failed run, or no run in 26h | Slack admin |

## Failure behavior

- **Insights model fails** → a template summary built from the KPIs is used; the report still ships.
- **Email/Sheets failure** → the Slack report and the stored `reports` row are unaffected; check the execution log for the failed node.
- **No activity in period** → the report says so plainly and recommends checking channel traffic instead of printing misleading zeros as performance.

## Testing

1. With Workflow B test traffic in the database, `POST /webhook/analytics/run` with `period_days: 7`.
2. Verify: Slack report arrives with KPIs and deltas; `select report_type, metrics->>'deflection_rate' from reports order by created_at desc limit 1;`
3. Health check: temporarily set `analytics.health_p95_max_ms` to `1` in config and run the hourly trigger manually — expect a Slack admin alert; restore the value after.

## Known limits (stated honestly)

- Cost figures inherit Workflow B's token estimation for agent replies (close, not billing-grade).
- Reports are delivered to Slack/email/Sheets; a visual dashboard (Looker Studio/Metabase on the same views, or the premium dashboard add-on) is the natural next layer.
- Validated structurally (JSON, connections, JS syntax) with unit tests for KPI math (deflection, weighted CSAT, deltas), all threshold alerts, Slack/email rendering and health evaluation. Not yet run against live credentials.

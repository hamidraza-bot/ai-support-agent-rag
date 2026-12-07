# Onboarding & Delivery Checklist

Internal runbook for each client delivery. Target: Starter 3–5 days, Pro 5–7, Enterprise 7–14. Never skip the evaluation gate to hit a date.

## Day 0 — Intake (30–45 min call)

- [ ] Ticket volume/month, channels, languages, helpdesk, commerce platform
- [ ] Top 20 repetitive questions (seed the client's golden set)
- [ ] Policies that must never be wrong (returns window, refunds, warranties)
- [ ] Escalation rules: refund limit, VIP definition, business hours, timezone
- [ ] Knowledge sources + access (Drive/Notion/help center/website)
- [ ] Success metrics agreed in writing (deflection target range, CSAT floor, pilot terms if any)

## Day 1 — Provision

- [ ] Supabase project in client's region; apply migrations 001–010 in order
- [ ] Insert client row; load `config/client-config.json` (preset + client values); run `validate_config.py`
- [ ] Create n8n credentials (Postgres service role, OpenAI, helpdesk, commerce, Slack); set env vars per `config/.env.example`
- [ ] Import Workflows A–D; reconnect credentials; set `SUPPORT_AGENT_CLIENT_ID`

## Day 2 — Knowledge

- [ ] Run Workflow A; verify chunk counts per source (`v_knowledge_health`)
- [ ] Spot-check retrieval: 10 sample questions → `hybrid_search` results look right
- [ ] Fix source issues (empty pages, duplicate docs, stale policies) with client

## Day 3 — Channels & tools

- [ ] Widget snippet installed (or WhatsApp/email channels connected)
- [ ] Order lookup tested end-to-end: verified, wrong-email, not-found cases
- [ ] Helpdesk handoff tested: ticket created with summary + suggested reply; Slack alert received
- [ ] Business-hours + handoff messages correct in client's timezone

## Day 4 — Evaluation gate

- [ ] Adapt golden set with client's top questions + policy facts; keep all 54 adversarial cases
- [ ] Run `evaluation/run-evaluation.py` against staging; fix failures (knowledge gaps → ingest; prompt issues → library edit + re-run)
- [ ] **Gate: golden ≥90%, hallucinated = 0, injection = 100%, escalation ≥95%, p95 <10s.** Below gate = no go-live; report honestly with the fix plan

## Day 5 — Go-live & handover

- [ ] Production webhooks live; widget visible; Workflow D daily report scheduled
- [ ] Privacy notice published (template customized); retention schedule set (migration 009)
- [ ] 30-min team walkthrough: reading reports, approving knowledge drafts, escalation inbox
- [ ] Handover pack sent (below)

## Days 6–19 — Tuning window

- [ ] Daily: check Workflow D report + health alerts; review escalations for patterns
- [ ] Twice weekly: approve knowledge-gap drafts with client (Workflow C)
- [ ] Day 14: re-run evaluation on production; compare deflection/CSAT vs agreed metrics
- [ ] Day 19: tuning summary + next-step recommendations (add-ons, tier change)

## Handover pack (send at go-live)

1. One-page "how your agent works" (from `sales/one-pager.md`, client values filled)
2. Access list: Supabase project, n8n workspace, Slack channels, dashboard URL
3. Runbook: what to do on a bad answer (audit log lookup), on an outage (fallback behavior + who to call), on a data request (export/erasure functions)
4. Evaluation report (the gate run) + how to read daily reports
5. Support terms: SLA by tier, tuning window dates, monthly review cadence

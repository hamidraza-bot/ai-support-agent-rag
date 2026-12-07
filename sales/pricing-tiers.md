# Pricing Tiers — AI Customer Support Agent (RAG)

Setup + monthly retainer model. Prices are starting points for US/UK/UAE/Canada/Australia SMBs; running-cost floors and ROI math are in `docs/cost-performance-model.md`. **Deflection is measured after launch with Workflow D analytics — never guaranteed in a quote.**

## Tiers

| | **Starter** | **Pro** ⭐ | **Enterprise** |
|---|---:|---:|---:|
| Setup (one-time) | $490 | $990 | $1,990 |
| Monthly | $149/mo | $299/mo | $599/mo |
| Conversations included | 500/mo | 2,000/mo | 10,000/mo |
| Overage | $0.40/conversation | $0.40/conversation | $0.30/conversation |
| Channels | Website widget | Widget + WhatsApp + Email | All channels incl. Slack/Telegram |
| Knowledge sources | 1 (upload or website) | 3 (Drive/Notion/site/help center) | Unlimited + custom sources |
| Order lookup | Shopify or WooCommerce | Shopify + WooCommerce | + custom commerce API |
| Helpdesk handoff | Email/Sheets | Zendesk/Freshdesk/Zoho/HubSpot | + custom routing rules |
| Languages | 2 | 6 (en/es/fr/de/ar/ur) | 6 + custom |
| Analytics | Daily Slack report | Daily + weekly insights | + dashboard add-on |
| Premium add-ons | — | Dashboard, streaming, semantic cache | Full bundle (all 7) |
| Evaluation gate | Included | Included + client golden set | Included + quarterly re-evaluation |
| Support | Email, 48h | Priority, 24h | Same-day + monthly review call |
| Go-live target | 3–5 days | 5–7 days | 7–14 days |

## Add-ons (à la carte, any tier)

| Add-on | Setup | Monthly |
|---|---:|---:|
| Admin dashboard & review UI | $490 | $49 |
| Voice channel (phone agent) | $990 | $99 + telephony |
| Streaming responses | $390 | $29 |
| WhatsApp media understanding | $290 | $29 |
| Semantic answer cache | $390 | $29 |
| Embedding gap clustering | $190 | included |
| Proactive order notifications | $490 | $49 |
| **Full bundle** | **$2,490** | **$199** |

## What setup includes (all tiers)

- Supabase database provisioning (migrations 001–010) in the client's region
- Client configuration (tone, hours, policies, channels) + validation
- Workflow deployment (n8n/Make/Zapier) with credentials reconnected
- Knowledge ingestion from agreed sources + retrieval tuning
- Widget installation (or channel setup) on the client's store/site
- Evaluation gate: 104-case suite adapted to the client's policies; go-live only on a full pass
- Privacy notice template + retention schedule configured
- Handover: admin walkthrough (30 min), written runbook, 14 days of post-launch tuning

## What monthly includes

- Hosting/operations of the automation (or monitoring if client-hosted)
- LLM + platform running costs up to the tier's conversation volume
- Daily analytics report; weekly knowledge-gap review (approve drafts with the client)
- Prompt/config tuning from real conversations; monthly evaluation re-run (Pro+)
- Incident response per the runbook in `docs/security-privacy-compliance.md`

## Quoting rules

1. Run `cost/cost-calculator.py` with the client's volume before quoting; state the volume and overage clearly.
2. Quote ROI with the client's own numbers: their ticket volume × their fully-loaded cost per ticket. Show the conservative case (40% deflection) alongside the target case.
3. Never guarantee a deflection percentage, CSAT score, or ranking outcome. Guarantee the process: evaluation-gated go-live, measured reporting, human escalation always available.
4. Annual prepay: 2 months free on monthly fees. Pilot offer: 30-day paid pilot at Starter setup with Pro features; converts to Pro on success metrics agreed upfront.
5. Client owns their data and knowledge at all times; export + deletion tooling is built in (migrations 004/009) and stated in the agreement.

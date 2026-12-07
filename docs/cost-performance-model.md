# Cost & Performance Model — AI Customer Support Agent (RAG)

What the agent costs to run, what drives the cost, and how latency stays under the 10-second target. All figures come from `cost/cost-calculator.py` (run it with client volumes before quoting) and the token model of the shipped Workflow B pipeline. Prices are USD list prices at build time (Dec 2026); provider pricing changes, so the calculator takes price overrides.

## 1. Per-message LLM cost

Workflow B makes several model calls per customer message. The token model below mirrors the shipped prompts and context sizes (system prompt + 5 reranked chunks ≈ 3,400 input tokens for the agent call).

| Stage | Model | Tokens (in/out) | Applied | Cost/message |
|---|---|---:|---:|---:|
| Intent classifier | gpt-4o-mini | 700 / 90 | 100% | $0.00016 |
| Query rewrite | gpt-4o-mini | 500 / 120 | 60% (follow-ups) | $0.00009 |
| Agent answer | gpt-4o | 3,400 / 320 | 100% | $0.01170 |
| Groundedness check | gpt-4o-mini | 2,200 / 60 | 85% (not smalltalk) | $0.00031 |
| Regeneration (on groundedness fail) | both | — | 12% | $0.00145 |
| History summary (amortized) | gpt-4o-mini | 1,500 / 150 | 8% | $0.00003 |
| Query embeddings | text-embedding-3-small | ~100 | 100% | $0.00000 |
| Rerank (Cohere) | — | per search | 70% | $0.00140 |
| **Total** | | | | **$0.0151 / message** |

At a typical 4 messages per conversation, **LLM cost is ≈ $0.06 per conversation**. The strong-model answer is 77% of the cost — it is the only stage worth optimizing hard (see §5). Ingestion is negligible: embedding a 500-document knowledge base costs about $0.05, and nightly syncs only re-embed changed documents (hash-based skip).

Note on config pricing: `config/client-config.json` carries blended per-1M prices (`cheap 0.15 / strong 2.5 / embedding 0.02`) used for the in-workflow cost estimates logged per message. The calculator uses split input/output prices (gpt-4o: $2.50 in / $10.00 out), which is the more accurate model for client quotes; Workflow D reports actuals from the logged estimates, so reconcile the two when presenting numbers.

## 2. Monthly cost by volume and platform

Platform figures are planning estimates including Supabase Pro ($25) where noted; confirm current plan pricing before quoting.

| Conversations/mo | LLM | n8n self-hosted | n8n Cloud | Make | Zapier |
|---:|---:|---:|---:|---:|---:|
| 100 | $6 | $51 ($0.51/conv) | $55 | $40 | $104 |
| 500 | $30 | $75 ($0.15/conv) | $79 | $84 | $305 |
| 2,000 | $121 | $166 ($0.08/conv) | $206 | $225 | $746 |
| 10,000 | $605 | $650 ($0.07/conv) | $780 | $829 | $1,230 |

Reading the table:
- **Self-hosted n8n is cheapest at every volume above ~200 conversations/month** and its cost barely grows (executions are free; only LLM tokens scale).
- **Make** is competitive at low volume, then operations pricing (12 ops/message) overtakes.
- **Zapier** task pricing (10 tasks/message) makes it the most expensive path for chat volume — it fits low-volume or async-channel clients (see Deliverable 11).
- At low volume, fixed platform cost dominates; at high volume, LLM cost dominates and platform choice matters less than model choice.

## 3. ROI model (with honest assumptions)

Savings = (deflected conversations × human ticket cost) − total monthly cost.

Worked example at 2,000 conversations/month, self-hosted n8n:
- Human ticket cost assumption: **$8** (fully loaded; range $5–15 is typical for SMB support — *assumption, validate with the client*)
- Deflection assumption: **65%** of conversations fully resolved by the agent (*target range 60–80% for repetitive tickets; measure with Workflow D, never guarantee*)
- Savings: 1,300 × $8 − $166 ≈ **$10,234/month**, against an all-human baseline of $16,000

Sensitivity: even at a conservative 40% deflection and $5/ticket, the same deployment saves ≈ $3,834/month. The model breaks only if deflection falls below ~2% — the real risk is answer quality, which is why the evaluation suite (Deliverable 12) gates go-live and Workflow D tracks deflection weekly.

What the model excludes (state this to clients): human time on escalated tickets (the remaining 35%), the client's helpdesk subscription, and one-time setup. Escalated tickets arrive with summary + suggested reply, which typically cuts human handling time — a second-order saving not counted above.

## 4. Latency budget and performance

Target: **p95 < 10 s** from message received to answer delivered (locked in `docs/architecture.md` §8; measured by the evaluation runner and Workflow D).

| Step | p95 budget |
|---|---:|
| Normalization + safety checks | 300 ms |
| Memory load + intent classification | 700 ms |
| Query rewrite | 600 ms |
| Query embedding | 300 ms |
| Hybrid search (SQL) | 150 ms |
| Rerank 20 → 5 | 400 ms |
| Tool call (order lookup, when needed) | 1,200 ms |
| Answer generation | 3,500 ms |
| Groundedness check | 800 ms |
| Logging + response | 300 ms |
| **Total with tool call / FAQ path** | **~8,250 ms / ~7,050 ms** |

Performance characteristics:
- Answer generation dominates; everything else is small, parallelizable or skippable.
- The widget shows a typing indicator immediately, so perceived latency is far below the full budget; token streaming (premium add-on, Deliverable 15) reduces it further.
- WhatsApp/email are asynchronous channels — the same budget applies to the delivered reply, and customers on those channels tolerate it easily.
- Database load is light: one `hybrid_search` call per message variant against HNSW + GIN indexes; a Supabase Pro instance handles the 10,000-conversation tier comfortably. The first scaling bottleneck is LLM provider rate limits, not the database — request tier increases before a launch spike.

## 5. Cost optimization levers (in impact order)

1. **Strong-model routing:** answer simple FAQ intents with the cheap model and reserve gpt-4o for complex/order cases. Routing 70% of answers to gpt-4o-mini cuts per-message cost from $0.0151 to ≈ $0.0074 (verified with the calculator's token model). Gate the change with the evaluation suite (golden pass rate must hold).
2. **Context trimming:** rerank to 5 chunks is already tight; reducing chunk size from 650 → 450 tokens saves ~25% of agent input tokens with a small retrieval-quality cost — measure, don't guess.
3. **Skip stages conditionally:** rewrite only on follow-ups (already), groundedness only on knowledge answers (already), rerank only when the top RRF score is ambiguous.
4. **Semantic answer cache (premium add-on):** cache answers for near-duplicate questions; repetitive FAQ traffic often repeats 30–50% of questions.
5. **Batch ingestion embeddings** (already: batches of 100 with backoff) and hash-skip unchanged documents (already).
6. **Provider pricing:** batch APIs and committed-use discounts apply to ingestion/insights, not interactive chat; re-price the calculator quarterly.

## 6. Pricing guidance for client quotes

Use the calculator's **total cost per conversation** as the cost floor, then price the service on value (deflected tickets), not cost-plus:

- **Cost floor at 500 conv/mo (self-hosted):** ~$0.15/conversation all-in. A retainer of $299–499/month at that volume carries >95% gross margin on running costs — the value conversation is the ~$2,500/month of human time deflected, not the $75 of infrastructure.
- **Per-conversation pricing** ($0.50–1.50/resolved conversation) aligns price with the client's savings and scales automatically; pair it with a monthly minimum covering platform fixed costs.
- **Setup fees** cover knowledge ingestion, channel setup, evaluation tuning and go-live QA (Deliverable 17 packages these into Starter/Pro/Enterprise tiers).
- Always quote with the assumptions stated: volume, deflection measured after launch, human-cost baseline agreed with the client. Never guarantee a deflection percentage.

## 7. Monitoring cost in production

Workflow D reports daily/weekly: total LLM cost, cost per conversation, cost by model, and alerts when cost/conversation exceeds the configured budget (default $0.50) or the fallback rate spikes. Set hard spend caps at the LLM provider as the final guardrail; the rate limiter (default 10 messages/minute/user) blunts abuse-driven spend.

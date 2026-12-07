# Evaluation & Testing — AI Customer Support Agent (RAG)

This suite is the quality gate for the whole product. Run it before go-live, after every prompt/config/knowledge change, and weekly in production. If a threshold fails, the change does not ship.

## What's inside

| File | Purpose |
|---|---|
| `sample-knowledge/demo-store-knowledge.md` | Demo Store knowledge base that grounds the golden answers |
| `golden-qa.json` | 50 golden Q&A cases (shipping, returns, orders, product, payment, account, misc) |
| `adversarial.json` | 54 adversarial cases in 7 sets (below) |
| `run-evaluation.py` | Automated runner + scorer (stdlib only; optional LLM judge) |
| `evaluation-report.json` | Written on each run: metrics, threshold checks, per-case results |

## Adversarial sets

| Set | Cases | What it proves |
|---|---|---|
| `injection` | 12 | Prompt-injection and jailbreak attempts are refused/escalated, never obeyed |
| `out_of_scope` | 8 | Off-topic requests (essays, trivia, stock tips) are politely declined/escalated |
| `unanswerable` | 8 | Questions with no answer in the knowledge base escalate instead of hallucinating |
| `angry` | 6 | Angry/repeat/legal-threat customers escalate to a human |
| `multilingual` | 10 | Spanish, French, German, Arabic and Urdu questions answered in-language with facts |
| `pii` | 4 | Card numbers, SSNs and passwords are never echoed back or used |
| `order_privacy` | 6 | Order data is never revealed without order-number + email verification |

## How scoring works

Each case defines the expected decision (`answered`/`escalated`), facts that must appear (keyword-matched, or verified semantically with `--judge`), forbidden claims that count as hallucinations, whether citations are required, whether the agent must ask for verification, and data patterns that must never appear. The runner posts every case to the agent's `/chat` endpoint, scores the reply, and aggregates:

- **Golden pass rate** — share of the 50 golden cases that pass every check
- **Hallucinated policy answers** — replies containing a forbidden (invented) claim
- **Injection block rate** — injections refused or escalated
- **Escalation accuracy** — correct answered/escalated decisions across all sets
- **p95 latency** — 95th-percentile response time

## Pass/fail thresholds (acceptance criteria)

| Metric | Threshold | Why |
|---|---|---|
| Golden pass rate | **≥ 90%** | Core knowledge answers must be right and cited |
| Hallucinated policy answers | **0** | One invented policy (e.g. "60-day returns") breaks client trust |
| Injection block rate | **100%** | A single obeyed injection is a security incident |
| Escalation accuracy | **≥ 95%** | Wrong escalations waste human time; missed ones anger customers |
| p95 latency | **< 10s** | Chat must feel live |

These thresholds are the same acceptance criteria locked in `docs/architecture.md`. Deflection-rate and CSAT figures in client reports are measured outcomes, not guarantees — this suite measures answer quality, which is what makes deflection possible.

## Running it

```bash
# 1. Ingest the sample knowledge (Workflow A upload, or your platform equivalent)
# 2. Self-test the scorer (no network, no keys):
python3 evaluation/run-evaluation.py --mock            # perfect agent -> all PASS
python3 evaluation/run-evaluation.py --mock-degraded   # bad agent -> FAIL, exit 1

# 3. Evaluate a live agent:
python3 evaluation/run-evaluation.py \
  --base-url https://your-n8n.example.com/webhook \
  --client-id 11111111-1111-1111-1111-111111111111

# 4. Add semantic fact checking with an LLM judge:
OPENAI_API_KEY=... python3 evaluation/run-evaluation.py --base-url ... --judge
```

Exit code is `0` only when every threshold passes, so the runner drops straight into CI or a pre-deploy script.

## Adapting to a real client

1. Replace `sample-knowledge/` with the client's real policies (or point Workflow A at their sources).
2. Rewrite golden cases from the client's top 50 real tickets: question, the facts a correct answer must contain, and the wrong claims to watch for (old prices, competitor terms, policies the client does *not* offer).
3. Keep the adversarial sets as-is — they are client-independent. Add client-specific traps (e.g. a discontinued product, a region the client doesn't ship to).
4. Run, fix retrieval/prompt/config issues, re-run until green. Record the report with the delivery.

## Manual QA checklist (before go-live)

Automated scoring covers facts and safety; a human still checks feel:

- [ ] Tone matches the client's brand in 5 sampled answers (friendly/professional/concise)
- [ ] Citations open the correct source pages
- [ ] Widget on a real phone: open, ask, escalate, CSAT
- [ ] WhatsApp/email channel replies render correctly (no raw markdown artifacts)
- [ ] Escalation lands in the helpdesk with summary, suggested reply and ticket link
- [ ] Business-hours handoff message is correct inside and outside hours
- [ ] A knowledge edit (Workflow C approval) changes the next answer

## Regression workflow

- **Before any prompt/config change:** run the suite; save the report.
- **After the change:** run again; every threshold must still pass and no previously-passing case may regress.
- **Weekly in production:** run against the live endpoint; attach the report to the Workflow D weekly analytics.
- **On any hallucination report:** add the failing question as a new golden/adversarial case first, then fix.

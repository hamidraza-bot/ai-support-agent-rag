# Objection Handling

Answer with the shipped mechanism, not adjectives. Every claim below maps to a file in this repo you can show.

## "AI will hallucinate and damage our brand."

Three independent gates prevent invented answers: (1) the agent may only use retrieved chunks and tool results, with `[n]` citations enforced in code; (2) a groundedness checker verifies every factual claim against those sources — failure triggers one regeneration, then escalation to a human; (3) go-live requires passing a 104-case evaluation with **zero** hallucinated policy answers tolerated. Every answer is logged with its chunks and scores, so any bad reply is auditable in minutes. Residual risk is not zero — no honest vendor claims that — which is why escalation is one tap away and refunds/payments are never automated.

## "We already have Zendesk / Intercom / a chatbot."

Keep it. This agent sits in front of your helpdesk and hands off into it with summaries and suggested replies — it reduces ticket volume, it doesn't replace your system of record. If your current bot answers from a fixed FAQ list, the difference is retrieval over your full knowledge, live order data, and a measured evaluation gate.

## "Our data is sensitive."

Your knowledge and conversations live in your own Supabase project (region of your choice) with row-level tenant isolation. PII is redacted before logging, order data requires code-verified identity, retention and erasure tooling is built in, and the full GDPR/CCPA pack (threat model, DPA checklist, incident runbook) ships with the product. Sub-processors are listed openly; LLM providers receive only the redacted query and retrieved snippets.

## "It's too expensive / we'll build it ourselves."

AI running cost is ≈$0.06 per conversation; the retainer covers operations, tuning and reporting. Building in-house means owning ingestion, retrieval tuning, safety filters, evaluation and on-call — the repo you're buying is that system, already tested (350+ unit tests, 104-case evaluation). The 30-day paid pilot exists precisely so you can judge on measured deflection, not a pitch.

## "Will it work in our customers' languages?"

Six languages ship (English, Spanish, French, German, Arabic, Urdu) with in-language templates and multilingual retrieval; the evaluation suite includes multilingual cases. Additional languages are a configuration + evaluation exercise, priced in Enterprise.

## "What happens when it doesn't know?"

It says so, creates a ticket with full context, and logs the question. Weekly, unanswered questions cluster into draft FAQs (facts it can't verify are marked `[VERIFY:]` for your team), and one approval makes the agent smarter instantly. Your knowledge base improves as a side effect of support.

## "How fast can we launch?"

Starter 3–5 days, Pro 5–7, Enterprise 7–14 — the long pole is usually access (helpdesk invites, API keys), not build time. Go-live waits for the evaluation gate, never the calendar.

## "What if we want to leave?"

Month-to-month after 90 days, 30 days' notice. Your data exports completely (built-in DSAR/export functions), and the workflows run on standard n8n/Supabase — no proprietary lock-in.

# Workflow C — Knowledge Gap Learning (n8n)

**File:** `n8n-workflow-c-knowledge-gap-learning.json`  
**Targets:** n8n 1.70+ · Supabase Postgres 15+ (migrations 001–008 applied)  
**Nodes:** 58 · **Connections:** 60

Workflow C closes the learning loop. Every question the agent could not answer lands in `unanswered_questions` (Workflow B). Once a day, Workflow C clusters those gaps, drafts a knowledge-base article for each cluster, and asks a human to approve it in Slack. Approved drafts are chunked, embedded and published immediately — the agent can answer that question from the next message on.

## How it works

```
Daily 09:00 UTC (or POST /kb-review/run-now)
  → Retire stale one-off gaps (pending, low occurrences, untouched 90+ days → ignored)
  → Fetch pending gaps → cluster similar questions (stemmed token similarity)
  → Per cluster (max 10/run):
      embed representative question → fetch related existing chunks (avoid duplication)
      → draft article (strong model): direct answer first, [VERIFY: ...] markers
        wherever a fact is unknown — the drafter never invents policy
      → store draft (kb_status = drafted)
      → Slack review request: questions, occurrences, draft preview,
        verification list, signed Approve / Reject links (expire in 7 days)
  → Slack summary
Approve link (GET /kb-review/approve?gap_id=..&token=..)
  → validate signed token → load draft → chunk → embed → upsert document + chunks
  → mark cluster gaps ingested → Slack confirmation → browser confirmation page
Reject link → mark rejected → Slack note → confirmation page
```

## The human-in-the-loop contract

- **Nothing publishes without a human click.** Drafts sit in `unanswered_questions.drafted_faq` with status `drafted` until approved.
- **Drafts never invent facts.** The drafting prompt forbids prices, dates, timeframes and policy terms that are not in related existing content. Unknowns become `[VERIFY: question]` markers, listed in the Slack message so the reviewer knows exactly what to confirm.
- **Reviewers can edit before approving.** Edit `drafted_faq` (and `draft_title`) in Supabase, then click Approve — the edited text is what gets published.
- **Links are signed and expiring.** Approve/reject URLs carry an HMAC-style SHA-256 token derived from the gap ID and `KB_REVIEW_SECRET`, valid for the current and previous week bucket (7–14 days). A leaked old link stops working.
- **Rejection is not permanent silence.** If customers keep asking, Workflow B records a fresh gap and it returns in a later review.

## Setup (10 minutes)

1. **Migration.** Run `database/008_workflows_c_d.sql` (adds review fields + `ignored` status).
2. **Import** the JSON in n8n.
3. **Credentials:** Supabase Postgres, OpenAI Bearer (header auth), Slack, and the webhook header-auth key for `/kb-review/run-now` — same credential set as Workflows A/B.
4. **Environment variables:**
   - `SUPPORT_AGENT_CLIENT_ID` — tenant UUID
   - `KB_REVIEW_SECRET` — long random string used to sign review links (treat like a password)
   - `N8N_PUBLIC_URL` — public base URL of your n8n instance, e.g. `https://n8n.yourdomain.com` (used to build approve/reject links)
5. **Config** (in `clients.config`, all optional):

   ```json
   {
     "slack_review_channel": "#support-kb-review",
     "gap_review": { "min_occurrences": 2, "max_clusters_per_run": 10,
       "stale_days": 90, "cluster_similarity": 0.5 }
   }
   ```

   `min_occurrences` is the bar for drafting; escalated gaps are always included. Lower `cluster_similarity` (0.3–0.4) if related questions are not grouping; raise it if unrelated questions merge.
6. **Activate.** Invite the Slack app to the review channel.

## Gap lifecycle

`pending` (recorded by Workflow B) → `drafted` (Workflow C wrote an article) → `approved` is skipped in practice: approval publishes immediately, ending at `ingested` with `published_document_id` set. `rejected` = human declined. `ignored` = stale one-off retired automatically. Published articles appear in `documents` with `source = 'kb_gap'` and are re-embedded on re-approval (version increments).

## Failure behavior

- **Drafting model fails** → a template draft with `[VERIFY: ...]` markers is stored and sent for review, so the gap still reaches a human.
- **Related-chunk lookup fails** → drafting continues without related content.
- **Publishing embedding fails** → the gap stays `drafted`, Slack is alerted, and clicking Approve again retries safely (document upsert is idempotent by gap ID).
- **Expired/invalid link** → 403 page explaining to use the latest Slack link.

## Testing

1. Seed gaps: run Workflow B test scenario 5 (unanswerable question) a few times, or insert rows into `unanswered_questions` with `kb_status='pending'` and `occurrence_count >= 2`.
2. `POST /webhook/kb-review/run-now` with the webhook key → expect a Slack draft with Approve/Reject links.
3. Click Approve → confirmation page + Slack "published" message; verify in SQL: `select title, source from documents where source='kb_gap';` and ask the agent the same question — it should now answer with a citation.
4. Click Reject on another draft → status `rejected`.

## Known limits (stated honestly)

- Clustering is lexical (stemmed token overlap), not semantic: "When will I get my refund money back?" may cluster separately from "How long do refunds take?" despite meaning the same. Each cluster still gets its own draft, so nothing is lost — only a little reviewer time. Embedding-based clustering is a natural upgrade once volume justifies it.
- Review happens in Slack + Supabase editing; there is no dedicated review UI in v1 (the dashboard add-on in Deliverable 15 covers this).
- Validated structurally (JSON, connections, JS syntax) with unit tests for clustering, signed-token expiry, chunking and the fallback draft. Not yet run against live Slack/OpenAI credentials.

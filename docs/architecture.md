# AI Customer Support Agent (RAG) — Architecture

**Version:** 1.0.0  
**Targets:** n8n 1.70+ (AI Agent, Vector Store, Embeddings and Chat Model nodes), Supabase Postgres 15+ with pgvector 0.7+, OpenAI `text-embedding-3-small` (1536 dimensions) by default  
**Audience:** implementers, agency operators, and technical client reviewers

## 1. System overview

The AI Customer Support Agent (RAG) answers customer questions **only** from a client's approved knowledge base, cites the sources it used, looks up live order data through verified tools when a question needs it, and escalates to a human with full context whenever it cannot or should not answer. Every conversation is logged as an auditable ticket trail, and every unanswered or poorly rated question feeds a weekly knowledge-gap loop that drafts new FAQ articles for human approval.

Design targets (validated by the evaluation suite in Deliverable 12, never guaranteed in advance):

- Deflect 60–80% of repetitive, knowledge-covered tickets
- First response in under 10 seconds at p95
- 24/7 availability in the customer's language
- Near-zero hallucination: the system prefers "I don't know — let me connect you with a human" over a guess

One deployment serves one client through one `client-config.json` plus a knowledge-base folder. The database schema is multi-tenant (`client_id` on every table), so an agency can also run several clients on one database with row-level isolation.

### Core principles

1. **Grounding over fluency.** No retrieved evidence, no factual answer. Policies, prices and dates are never invented.
2. **Escalation is a feature, not a failure.** Every escalation carries transcript, summary, order data and a suggested reply, so the human starts ahead.
3. **Config, not code.** Changing a client means editing `client-config.json` and dropping documents into the knowledge folder.
4. **Fail safe.** If the LLM, vector store or helpdesk is down, the customer still gets a graceful message and a ticket is still created.
5. **Everything is logged.** Retrieved chunk IDs, scores, models, tokens, latency and the decision path are stored for audit and evaluation.

## 2. System diagram

```mermaid
flowchart TB
    subgraph Sources["Knowledge sources"]
        GD[Google Drive folder]
        NT[Notion pages]
        WS[Website sitemap]
        HC[Shopify / Zendesk help center]
        UP[Manual upload webhook<br/>PDF DOCX TXT MD CSV]
    end

    subgraph Ingest["Workflow A — Knowledge ingestion (n8n)"]
        EXT[Extract and clean<br/>strip boilerplate, keep headings/tables]
        CHK[Heading-aware chunking<br/>500–800 tokens, 80 overlap<br/>title + section-path prefix]
        HSH[Hash and change detection<br/>re-embed only changed docs]
        EMB[Embeddings<br/>text-embedding-3-small<br/>batch, retry, backoff]
        UPS[Upsert to vector store]
        RQ[Retry queue + admin alert]
    end

    subgraph Store["Data layer"]
        PG[(Supabase Postgres + pgvector<br/>documents, chunks, conversations,<br/>messages, tickets, escalations,<br/>feedback, unanswered, audit)]
        ALT[(Alternative: Pinecone<br/>one namespace per client)]
    end

    subgraph Channels["Customer channels"]
        WID[Website chat widget]
        WA[WhatsApp<br/>Twilio / Meta Cloud API]
        EM[Email inbound]
        SL[Slack / Telegram support]
    end

    subgraph Chat["Workflow B — Support chat agent (n8n)"]
        NORM[Normalize to one schema]
        SAFE[Pre-processing and safety<br/>language, PII redaction, spam,<br/>injection detection, rate limit]
        MEM[Conversation memory<br/>last N messages + summary]
        INT[Intent classification<br/>cheap model, strict JSON]
        RW[Query rewriting<br/>standalone + 2–3 variants]
        RET[Hybrid retrieval<br/>vector + keyword, RRF<br/>top 20 → rerank → best 5]
        TOOL[Tools<br/>lookup_order, returns,<br/>create_ticket, business hours]
        GEN[Answer generation<br/>strong model, citations]
        GRD[Groundedness check<br/>cheap model, strict JSON]
        CONF[Confidence and escalation logic]
    end

    subgraph Human["Human handoff"]
        HD[Helpdesk<br/>Zendesk / Freshdesk / Zoho /<br/>HubSpot / Google Sheets]
        SAL[Slack escalation alert]
    end

    subgraph Learn["Workflow C — Human-in-the-loop"]
        RES[Resolution webhook]
        GAP[Weekly knowledge-gap report<br/>LLM-drafted FAQs for approval]
    end

    subgraph Report["Workflow D — Analytics"]
        DIG[Daily / weekly digest<br/>Slack + email]
        BI[Looker Studio / Metabase<br/>SQL views]
    end

    GD --> EXT
    NT --> EXT
    WS --> EXT
    HC --> EXT
    UP --> EXT
    EXT --> CHK --> HSH --> EMB --> UPS --> PG
    EMB -. failure .-> RQ
    UPS -. alternative .-> ALT

    WID --> NORM
    WA --> NORM
    EM --> NORM
    SL --> NORM
    NORM --> SAFE --> MEM --> INT --> RW --> RET
    RET <--> PG
    RET --> TOOL --> GEN --> GRD --> CONF
    CONF -->|confident answer| WID
    CONF -->|escalate| HD
    CONF -->|escalate| SAL
    CONF --> PG

    HD --> RES --> GAP
    GAP -->|approved drafts| EXT
    PG --> DIG
    PG --> BI
```

## 3. Components and why each was chosen

| Component | Choice | Why | Alternative considered |
|---|---|---|---|
| Orchestration | n8n (self-hosted or Cloud) | Visual workflows a client can inspect, native AI Agent / Vector Store / Embeddings nodes, webhooks for every channel, no per-task pricing cliff at high volume | Make.com and Zapier versions are provided (Deliverables 10–11) for clients already on those platforms; both have real limits for retrieval-heavy pipelines |
| Vector + relational store | Supabase Postgres + pgvector | One database holds vectors, conversations, tickets and analytics; hybrid search (vector + full-text) in a single SQL function; row-level security for multi-tenancy; predictable flat pricing | Pinecone: faster to start, excellent at very large vector counts, but a second system to sync, no SQL analytics, and metadata-only filtering. See Section 6 |
| Embeddings | OpenAI `text-embedding-3-small`, 1536 dims | Strong multilingual quality per dollar; batch API; stable dimension for the schema | `text-embedding-3-large` (3072 dims, higher cost, schema change), Cohere embed, open models via a hosted endpoint — all swappable in config, dimension must match the `chunks.embedding` column |
| Cheap model | Small fast LLM (configurable) | Intent classification, query rewriting, groundedness checks and summarization are high-volume, low-complexity calls | Running every step on the strong model roughly triples cost per conversation for no measured quality gain on these steps |
| Strong model | Frontier LLM (configurable) | Final answer generation and escalation summaries need the best instruction-following and multilingual quality | A mid-tier model is acceptable for Starter tier if evaluation thresholds still pass |
| Reranking | Cohere Rerank, or LLM-based reranker fallback | Hybrid retrieval returns 20 candidates; reranking to the best 5 measurably improves citation precision | Skipping rerank and passing top 5 by RRF score alone — supported by config flag, lower quality |
| Helpdesk | Zendesk default; Freshdesk, Zoho Desk, HubSpot Service Hub, Google Sheets switchable | Escalation must land where the client's team already works | Email-only escalation is supported as a last-resort fallback path |
| Commerce tools | Shopify / WooCommerce APIs | Order status and returns are the top ticket drivers for e-commerce clients | Generic REST tool stub for other platforms, same verification rules |
| Alerting | Slack | Instant, rich escalation cards where support teams already are | Email digest fallback if Slack is not configured |

## 4. Data flow A — knowledge ingestion

1. **Trigger.** A scheduled nightly sync, a Google Drive folder watcher, or a manual "ingest now" webhook starts Workflow A for one `client_id`.
2. **Fetch.** Each source adapter returns raw documents with `source`, `title`, `url`, `language` and `tags`. Website ingestion walks the sitemap and fetches each URL; help-center ingestion uses the platform API; uploads accept PDF, DOCX, TXT, MD and CSV.
3. **Extract and clean.** HTML boilerplate (nav, footer, cookie banners, scripts) is stripped while headings, lists and tables are preserved as Markdown structure. PDFs and DOCX files are converted to text with heading levels retained where the source provides them.
4. **Hash and change detection.** Each cleaned document is hashed (SHA-256 over normalized text). If the hash matches the stored `documents.content_hash`, the document is skipped. Changed documents get a new `version`; documents missing from the source are soft-deleted (`is_active = false`) so history survives.
5. **Chunk.** A heading-aware recursive splitter produces 500–800 token chunks with 80-token overlap. Every chunk is prefixed with its document title and section path (for example `Returns Policy > International Orders`) so the embedding carries context — this is contextual chunking, and it is the single largest retrieval-quality lever after hybrid search.
6. **Embed.** Chunks are embedded in batches with retries and exponential backoff. A document that fails after retries goes to the ingestion retry queue (`ingestion_errors`) and triggers an admin Slack alert; the rest of the run continues.
7. **Upsert.** Chunks are written to Supabase (or Pinecone) keyed by `document_id + chunk_index`, replacing the previous version's chunks only after the new embeddings succeed, so a failed re-ingest never leaves a document half-searchable.
8. **Log.** The run writes an `ingestion_runs` row: documents seen, changed, skipped, chunks written, tokens embedded, estimated cost, duration, errors.

## 5. Data flow B — a live customer question

1. **Entry and normalization.** The widget, WhatsApp, email or Slack message is normalized into one schema: `{conversation_id, channel, customer_id, name, email, message, language, attachments, timestamp}`. Channel adapters are thin; everything downstream is channel-agnostic.
2. **Pre-processing and safety.** Language detection; PII redaction for logs (card numbers, passwords and similar patterns are masked before storage); spam/abuse filtering; prompt-injection detection (instruction-override patterns, role-play jailbreaks, hidden instructions in pasted text); per-user rate limiting from config.
3. **Memory.** The last N messages (config, default 10) load from `messages`; older history is replaced by a rolling summary so token cost stays bounded on long conversations.
4. **Intent classification.** A cheap model returns strict JSON: one of `faq`, `order_status`, `refund_return`, `billing`, `technical_issue`, `complaint`, `sales_question`, `human_request`, `smalltalk`, `out_of_scope`, with a confidence score.
5. **Query rewriting.** The follow-up message plus history becomes one standalone search query ("What about the blue one?" becomes "Is the blue variant of product X in stock?"), plus 2–3 variants for multi-query retrieval when enabled.
6. **Retrieval.** `hybrid_search` combines pgvector cosine similarity with Postgres full-text search using Reciprocal Rank Fusion, filtered by `client_id`, `language`, `tags` and `is_active`, returning the top 20. A reranker reduces these to the best 5. Chunks below the configured relevance threshold are discarded — an empty result is a valid, honest outcome that routes to escalation, not to guessing.
7. **Tools.** For `order_status` and `refund_return` intents, the agent calls `lookup_order` or `check_return_eligibility`. Order data is revealed **only** after the customer supplies both the order number and the email used at checkout, and the tool verifies the pair server-side. `get_business_hours` answers availability questions from config.
8. **Generation.** The strong model answers only from the retrieved chunks and tool results, citing sources as `[1]`, `[2]` with links, in the customer's language and the configured brand tone, within the configured length limit. If context is insufficient, it says so and offers a human.
9. **Groundedness check.** A second cheap-model call verifies every factual claim in the draft against the retrieved chunks and returns strict JSON. Unsupported claims trigger one regeneration; a second failure escalates.
10. **Confidence and escalation.** Escalation fires when any configured trigger matches: retrieval score below threshold, groundedness failed twice, explicit human request, negative sentiment, VIP customer, legal/safety/payment-dispute keywords, the same issue repeated 3+ times, or a refund above the configured amount.
11. **Handoff.** The escalation creates a helpdesk ticket containing the transcript, AI summary, customer and order details, intent, sentiment, priority and a suggested reply, posts a Slack alert card with the ticket link, and tells the customer what happens next and the expected response time in their timezone.
12. **Logging and feedback.** The message, retrieved chunk IDs, scores, model, token usage, latency and decision path are written to the database. The customer can rate the answer (thumbs up/down) and receives a 1–5 CSAT survey at conversation end.

```mermaid
sequenceDiagram
    participant C as Customer
    participant W as Workflow B (n8n)
    participant DB as Supabase
    participant SH as Shopify / WooCommerce
    participant HD as Helpdesk + Slack

    C->>W: Question (any channel)
    W->>W: Safety checks, intent, query rewrite
    W->>DB: hybrid_search (top 20 → rerank → 5)
    DB-->>W: Chunks + scores + sources
    alt Order or returns question
        W->>C: Ask for order number + checkout email
        C-->>W: Verification details
        W->>SH: lookup_order (verified pair)
        SH-->>W: Status, tracking, ETA
    end
    W->>W: Generate answer with citations
    W->>W: Groundedness check
    alt Grounded and confident
        W-->>C: Answer with [1] [2] citations
    else Any escalation trigger
        W->>HD: Create ticket + Slack alert
        W-->>C: Handoff message + expected response time
    end
    W->>DB: Log messages, scores, tokens, latency, decision
```

## 6. Supabase vs Pinecone — trade-offs

| Dimension | Supabase (Postgres + pgvector) — default | Pinecone — alternative |
|---|---|---|
| Systems to operate | One: vectors, tickets, analytics and audit share a database | Two: Pinecone for vectors plus Postgres (or Sheets) for everything else, kept in sync |
| Search | True hybrid search in SQL: vector + full-text + metadata filters + RRF in one function | Vector search with metadata filters; keyword/hybrid requires Pinecone sparse-dense setup and separate handling |
| Multi-tenancy | `client_id` column + row-level security; one database serves many clients safely | One namespace per client; isolation is by namespace discipline, not enforced by the database |
| Analytics | SQL views over conversations, tickets and feedback (Deliverable 6) | No analytics; export to another system |
| Scale ceiling | Comfortable to ~1–5M chunks per database with HNSW; beyond that, partition by client or shard | Built for tens of millions of vectors with minimal tuning |
| Latency | Single-digit to low-tens of ms for filtered HNSW search at this scale; one network hop for search + logging | Very low vector latency, but search and logging are two systems and two hops |
| Cost shape | Flat instance cost; grows in steps | Per-vector / per-query pricing; cheap at small scale, linear at large scale |
| Lock-in | Open Postgres; export is a `pg_dump` | Proprietary API; migration means re-embedding or exporting vectors |
| Best fit | Default for this product: ≤10k docs per client, agency multi-tenant, SQL reporting | A single client with millions of chunks, or a team already standardized on Pinecone |

**Recommendation:** ship Supabase as the default. The Pinecone path (Deliverable 2 notes) swaps only the vector upsert and search calls; chunking, prompts, tools and escalation are unchanged.

## 7. Scalability

### Knowledge scale: 10,000 documents

- Average document: ~2,000 tokens → ~3 chunks at 650 tokens average → **~30,000 chunks** per client at 10k documents. A large help center with long guides may reach 60–80k chunks; the design holds.
- Vector storage: 30,000 × 1536 dims × 4 bytes ≈ **185 MB** raw vectors, plus HNSW index overhead (roughly 1.5–2×) → well under 1 GB. Supabase's smallest production tiers handle this comfortably.
- Ingestion throughput: embedding batches of 100 chunks per API call → 300 calls for a full 30k-chunk ingest, minutes not hours. Nightly re-sync only embeds changed documents (typically <2% churn), so steady-state cost is small.
- HNSW parameters (`m = 16`, `ef_construction = 64`) balance recall and build time at this scale; `ef_search` is raised at query time when a client's evaluation shows recall gaps.

### Conversation scale: 5,000 conversations per day

- Average conversation: ~4 customer messages → ~20,000 chat pipeline runs/day, peaking at roughly 3× the daily average in business hours → **~2–3 runs/second at peak**, each run making 3–5 external calls (classify, embed, search, generate, groundedness).
- n8n: a single mid-size instance (2 vCPU / 4 GB) in queue mode with 2–3 workers absorbs this; webhook response is decoupled from slow steps where the channel allows it. Beyond ~15k conversations/day, add workers horizontally — workflows are stateless between nodes because all state lives in Postgres.
- Database: 20,000 runs/day × ~6 rows written (messages, audit, feedback) ≈ 120k rows/day, trivial for Postgres. Indexes on `client_id + created_at` keep analytics views fast; monthly partitioning of `messages` and `audit_log` is documented in the schema for clients past ~1M rows.
- Rate limits: per-user limits (config) plus provider-side retry with backoff protect against abuse-driven cost spikes; a global daily spend cap per client halts generation and routes to human handoff with a graceful message rather than failing silently.

### Where it breaks first, and the fix

| Bottleneck | Symptom | Fix |
|---|---|---|
| LLM provider rate limits | 429s at peak | Backoff + fallback model (config), then provider tier upgrade |
| n8n single instance | Queue lag, webhook timeouts | Queue mode + additional workers |
| Vector recall at large chunk counts | Evaluation recall drops | Raise `ef_search`, then per-client partitioning, then Pinecone for that client |
| Helpdesk API limits | Ticket creation retries | Retry queue with backoff; ticket is never lost because the conversation is already logged in Postgres |

## 8. Latency budget (per customer message)

Target: **under 10 seconds at p95** from message received to answer delivered.

| Step | Budget (p95) | Notes |
|---|---:|---|
| Channel normalization + safety checks | 300 ms | Regex + local rules; injection classifier is a cheap-model call only when heuristics flag risk |
| Memory load + intent classification | 700 ms | Cheap model, strict JSON, small prompt |
| Query rewrite (+ variants) | 600 ms | Cheap model; skipped for first messages with no history dependence |
| Query embedding | 300 ms | Single embedding call, batched across variants |
| Hybrid search (SQL) | 150 ms | HNSW + GIN with RRF in one function |
| Rerank 20 → 5 | 400 ms | Cohere Rerank or LLM reranker |
| Tool calls (when needed) | 1,200 ms | Shopify/WooCommerce lookup; only on order/returns intents |
| Answer generation | 3,500 ms | Strong model, streamed to the widget where the channel supports it |
| Groundedness check | 800 ms | Cheap model, strict JSON |
| Logging + response | 300 ms | Async where the channel allows |
| **Total (with tool call)** | **~8,250 ms** | Leaves ~1.7 s headroom under the 10 s target |
| **Total (FAQ path, no tool)** | **~7,050 ms** | The majority of traffic |

Streaming: the website widget receives tokens progressively (typing indicator, then streamed text), so perceived latency is far lower than the full-generation budget. WhatsApp and email are inherently non-streaming; the budget above is the delivered-message time.

## 9. Failure modes and mitigations

| Failure | Detection | Customer experience | System behavior |
|---|---|---|---|
| LLM provider down or rate-limited | HTTP error / 429 after retries | Graceful message: "I'm having trouble right now — I've passed your question to our team" | Automatic fallback model from config; if all models fail, create a ticket from the logged conversation and escalate |
| Vector DB unreachable | Search timeout / connection error | Same graceful handoff message | Ticket created from Postgres-logged conversation (logging does not depend on search); admin alerted |
| Retrieval returns nothing relevant | Top score below threshold | Honest "I don't have that information" + human offer | Question logged to `unanswered_questions` for the knowledge-gap loop |
| Groundedness check fails twice | Strict-JSON verdict | Human handoff, no unsupported answer sent | Draft and verdict stored in audit log for evaluation review |
| Shopify/WooCommerce API down | Tool timeout after retries | "I can't check your order right now" + ticket with the order number attached | Escalation includes everything the customer already provided, so they never repeat themselves |
| Helpdesk API down | Ticket creation failure | Customer still told a human will follow up | Conversation is already in Postgres; ticket creation retries from the queue and the Slack alert fires immediately |
| Prompt-injection attempt | Heuristic + classifier | Neutral refusal or a normal safe answer to the legitimate part | Attempt logged with pattern matched; system prompt never disclosed; retrieved text is always treated as data |
| Abuse / cost attack | Per-user rate limit, daily spend cap | Polite slow-down message | Generation pauses for that user/client; humans take over; admin alerted |
| Knowledge base goes stale | Ingestion run failures, gap report growth | Answers remain grounded in the last good version | Failed docs sit in the retry queue with alerts; stale-but-approved content beats fresh-but-broken content |
| Wrong answer reaches a customer | Thumbs-down, CSAT, evaluation re-runs | Human follow-up on the ticket | Answer, chunks and scores are in the audit log, so the root cause (retrieval, chunking or generation) is diagnosable and fixable |

## 10. Multi-tenancy and isolation

- Every table carries `client_id`. Every query in every workflow filters by it; `hybrid_search` requires it as a parameter with no default, so a missing filter fails loudly instead of leaking.
- Row Level Security policies (Deliverable 2) restrict the `authenticated` role to rows matching the `client_id` claim; n8n connects with the service role and enforces `client_id` in every query it issues.
- Pinecone alternative: one namespace per client, named by `client_id`, with the same metadata filters.
- Secrets are per-client credentials in n8n's credential store and environment variables — never in workflow JSON, never in the repo.

## 11. Configuration-driven design

`client-config.json` (Deliverable 8) controls company identity, tone, languages, business hours and timezone, escalation thresholds, return/refund rules, VIP rules, helpdesk and vector-DB choice, cheap/strong models, Slack channels, allowed and forbidden topics, response-length limits and widget branding. Workflows read config at the start of each run; no workflow edit is needed per client. Thresholds that affect safety (relevance, groundedness, refund amounts, rate limits) all live in config so a client can tighten them without a redeploy.

## 12. Deployment topologies

1. **Single client (default).** One Supabase project, one n8n instance (Cloud or self-hosted), one config. Fastest path to first value.
2. **Agency multi-tenant.** One Supabase project with RLS isolation, one n8n instance, one config per client, per-client credentials and Slack channels. Lower marginal cost per client; requires disciplined `client_id` handling, which the schema enforces.
3. **Client-owned infrastructure.** The same repo deployed into the client's own Supabase and n8n accounts. The handover checklist (Deliverable 17) covers credential transfer and access removal.

## 13. Assumptions and non-goals

**Assumptions (explicit):**

- Embedding dimension is 1536 (`text-embedding-3-small`). Switching embedding models requires re-embedding and, if the dimension changes, a schema migration.
- The client's knowledge exists in at least one ingestible source (Drive, Notion, website, help center or files). The product does not invent knowledge; an empty knowledge base produces honest escalations, not answers.
- Order lookup requires Shopify or WooCommerce (or a REST endpoint with the same verification contract). Order data is never revealed without order-number + checkout-email verification.
- Deflection, latency and CSAT figures are targets measured by the evaluation suite and live analytics, not guarantees.
- n8n version target is 1.70+; workflow JSON uses current AI nodes and `{{ $json.field }}` expression syntax.

**Non-goals for v1:**

- The agent never processes payments, issues refunds directly, or changes orders — it checks eligibility and escalates money movement to humans.
- No autonomous outbound marketing. Proactive order-delay notifications exist only as an optional add-on (Deliverable 15).
- Voice is an add-on on the same knowledge base, not part of the core chat pipeline.

## 14. Acceptance criteria

A client deployment is accepted when the evaluation suite (Deliverable 12) passes on that client's own knowledge base: ≥90% correct answers on the golden set, 0% hallucinated policy answers, 100% of prompt-injection attempts blocked or safely refused, correct escalation on ≥95% of escalation cases, and p95 latency under 10 seconds — plus one full manual QA pass of the checklist.

# Premium Add-ons — AI Customer Support Agent (RAG)

Optional upgrades that raise price and retention without touching the core product. Every add-on is built, tested and priced below; sell them individually or as the Enterprise bundle (Deliverable 17).

## Catalog

| # | Add-on | What the client gets | Setup | Monthly |
|---|---|---|---:|---:|
| 1 | **Admin dashboard & review UI** | KPIs, knowledge-gap review queue with one-click publish, conversation browser — replaces Slack+Supabase review | $490 | $49 |
| 2 | **Voice channel** | Phone support agent (Twilio): speech in, grounded answers out, live transfer on escalation | $990 | $99 + telephony usage |
| 3 | **Streaming responses** | Instant status + sentence-streamed answers in the widget; perceived latency <1s | $390 | $29 |
| 4 | **WhatsApp media understanding** | Voice notes transcribed, product/damage photos described, documents ingested | $290 | $29 |
| 5 | **Semantic answer cache** | Near-duplicate questions answered from cache: −30–50% LLM cost, ~200ms replies | $390 | $29 |
| 6 | **Embedding-based gap clustering** | Paraphrase-aware knowledge-gap grouping; better FAQ drafts from Workflow C | $190 | included |
| 7 | **Proactive order notifications** | WhatsApp shipped/delivered/delayed templates; replies land in the agent | $490 | $49 |

**Bundle:** all seven = $2,490 setup + $199/month (vs $3,230 + $284 separately). Prices are starting points for US/UK/UAE SMBs; adjust by market. Running-cost floors are in Deliverable 14.

---

## 1. Admin dashboard & review UI

**File:** `addons/dashboard.html` (single file, zero dependencies, works in demo mode out of the box).

- KPI cards from the shipped analytics views: conversations, deflection rate, CSAT, p95 latency, cost/conversation, fallback rate.
- **Review queue:** drafted knowledge gaps from Workflow C with editable drafts, `[VERIFY:]` markers highlighted, Approve & publish / Reject / Save edits wired to Workflow C's signed endpoints.
- Top intents and escalation reasons (7-day), recent conversations with decision + CSAT.
- Live mode: set `window.DASHBOARD_CONFIG = { supabaseUrl, supabaseAnonKey, clientId, workflowCBaseUrl }` and host the file anywhere static. RLS keeps each tenant's data separate; use a tenant-scoped login for production.
- Verified: 9/9 DOM tests (KPI math, gap rendering, VERIFY flagging, review actions).

## 2. Voice channel

**File:** `addons/voice/voice-webhook-handler.js` (TwiML builder + payload normalizer).

Flow: Twilio number → greeting + speech gather → transcript to Workflow B `/chat` (channel `voice`) → spoken reply (citations/markdown stripped for natural TTS) → escalation dials a human transfer number, or creates a callback ticket. Low-confidence speech asks for a repeat instead of guessing; calls cap at 12 turns.

- STT: Twilio speech recognition built in; Whisper recommended for accents/multilingual.
- TTS: Polly voices built in; ElevenLabs/OpenAI TTS via `<Play>` for premium brand voices.
- Cost: telephony ≈ $0.01–0.03/min + the same ~$0.015/message LLM cost. Latency: voice turns add ~1–2s of STT/TTS around the core budget — acceptable for phone support, and the evaluation suite's thresholds still apply to answer quality.
- Setup: buy a Twilio number, point its voice webhook at the handler (n8n webhook node, Make scenario, or serverless), set `VOICE_TRANSFER_NUMBER`.
- Verified: 7/7 unit tests (TwiML flows, escalation dial, turn cap, XML escaping, low-confidence flag).

## 3. Streaming responses (SSE proxy)

**File:** `addons/streaming-proxy/server.js` (zero-dependency Node).

The widget connects to `POST /chat/stream`; the proxy emits `status` events instantly (received → searching → writing), then streams the **verified** answer sentence-by-sentence, then `meta` (citations, decision) and `done`. Streaming starts only after the groundedness gate passes — unverified tokens are never shown, so the safety model is unchanged while perceived latency drops under a second.

- Deploy: any Node host or container; `AGENT_CHAT_URL` points at Workflow B. Health endpoint included.
- True token streaming (streaming the LLM directly and swapping text if groundedness fails) is documented as a variant but not recommended: a visible mid-stream correction damages trust more than a 1s status delay.
- Verified: SSE event sequence + health endpoint tested against a mock upstream.

## 4. WhatsApp media understanding

**File:** `addons/whatsapp-media/transcribe-media.js`.

- **Voice notes → Whisper** transcription with language detection; the transcript enters Workflow B prefixed `[Voice note transcript]` so the audit log shows its origin.
- **Images → vision description** tuned for support: product, damage, error text transcribed exactly, labels read when legible; people are never identified; the agent answers from the description + knowledge (e.g. damaged-item policy).
- **Documents → Workflow A ingestion** (a customer-sent manual becomes knowledge only after the normal review path — never auto-trusted).
- Meta media download (two-step metadata + binary) and localized fallback messages included.
- Integration point: Workflow B "Normalize Message" media branch. Verified: 5/5 unit tests.

## 5. Semantic answer cache

**File:** `database/010_premium_addons.sql` (table + `find_cached_answer` / `store_cached_answer` / `invalidate_answer_cache`).

- Strict 0.95 cosine threshold, per-language, 7-day TTL, hit counters.
- **Automatic invalidation:** entries carry the knowledge version at store time; any ingestion that bumps a document version makes older entries unreachable. Bulk edits can call `invalidate_answer_cache`.
- Integration: in Workflow B, after query embedding, call `find_cached_answer`; on hit, skip retrieval/generation/groundedness and log decision `answered` with cache metadata. Only cache grounded, cited answers — never escalations, order lookups, or anything containing customer-specific data.
- Expected effect: repetitive FAQ traffic (often 30–50% of volume) drops to ~200ms and near-zero marginal cost. Measure hit rate in Workflow D before promising savings.

## 6. Embedding-based gap clustering

**Files:** migration 010 (`question_embedding` column + `gap_cluster_candidates` / `similar_gaps`) + `addons/clustering/cluster-by-embedding.js`.

Replaces Workflow C's lexical clustering with cosine clustering (threshold 0.80, member-max, representative = most-asked). Paraphrases group correctly, so one FAQ draft covers "where is my refund?" + "money back status?" + "refund kab milega?". Workflow B writes the gap embedding when logging (it already embeds the question); a one-time backfill embeds existing gaps. Verified: paraphrase clustering unit tests.

## 7. Proactive order notifications

**File:** `addons/notifications/order-notification.js`.

- WhatsApp template payloads for shipped / out-for-delivery / delivered / delayed, with Meta Cloud API shape, E.164 normalization, and a Shopify fulfillment-webhook mapper.
- Templates must be pre-approved in Meta Business Manager (names fixed in the file); replies to notifications enter Workflow B with the order context, turning "where is my order?" tickets into conversations the agent already understands.
- Proactive notifications typically reduce order-status tickets at the source — measure with Workflow D's intent mix before/after.
- Verified: payload building, phone normalization, Shopify mapping unit tests.

## Delivery notes

- Add-ons 5 and 6 need migration 010 applied; add-on 1 needs Workflow C endpoints reachable; add-ons 2/4/7 need the client's Twilio/Meta accounts (their numbers, their templates).
- Every add-on ships behind config: disable without code changes (`addons` block in `client-config.json` at onboarding).
- Re-run the evaluation suite (Deliverable 12) after enabling add-ons 3–6; cache and clustering change answer paths and must keep thresholds green.
- Honest limits: voice quality depends on telephony STT/TTS providers; cache savings depend on question repetition; notification templates need Meta approval lead time (1–3 days).

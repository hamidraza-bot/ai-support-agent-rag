# Pinecone alternative to Supabase pgvector

Use this path when a client already runs Pinecone, or when one client's
knowledge base grows past the comfortable pgvector range (roughly 1–5M
chunks in one database). Everything else in the product — chunking,
prompts, tools, escalation, ticketing — is unchanged. Only the vector
upsert in Workflow A and the retrieval call in Workflow B swap.

Conversations, tickets, feedback and analytics still live in Postgres
(Supabase). Pinecone replaces **only** the `chunks.embedding` storage and
the vector half of search.

## Index specification

| Setting | Value |
|---|---|
| Dimension | 1536 (`text-embedding-3-small`) |
| Metric | Cosine |
| Cloud / region | Match the client's data-residency requirement; keep it in the same region as n8n to protect the latency budget |
| Pod / serverless | Serverless for most clients; pods only for sustained high query volume |

## Tenancy: namespaces

- One namespace per client, named by the client's `slug`
  (for example `demo-store`), matching `clients.slug` in Postgres.
- Every upsert, query and delete carries the namespace. There is no
  cross-namespace query in this product; a missing namespace must be
  treated as a bug, exactly like a missing `client_id` in SQL.
- Pinecone does not enforce isolation the way Postgres RLS does. Namespace
  discipline in the workflows is the isolation boundary, so the namespace
  is always taken from `client-config.json`, never from customer input.

## Vector record shape

Vector ID: `{document_id}:{chunk_index}` — deterministic, so re-ingesting
a changed document overwrites its chunks in place and stale chunk IDs can
be computed and deleted.

Metadata stored on every vector:

```json
{
  "client_id": "11111111-1111-1111-1111-111111111111",
  "document_id": "…",
  "chunk_index": 3,
  "title": "Returns and Refunds Policy",
  "url": "https://demo-store.example.com/policies/returns",
  "section_path": "Returns Policy > International Orders",
  "language": "en",
  "tags": ["returns", "refunds", "policy"],
  "is_active": true,
  "content": "Returns and Refunds Policy > International Orders\n\n…chunk text…",
  "token_count": 642
}
```

The chunk text rides in metadata because Pinecone returns metadata with
matches; Workflow B needs the text for the generation prompt and citations
without a second database round-trip. Keep chunks at the same 500–800
token size so metadata stays within Pinecone's per-record limits.

## Query equivalent of hybrid_search

Pinecone path (Workflow B, Pinecone branch):

1. Query the client's namespace with the query embedding, `topK: 20`,
   `includeMetadata: true`, and a metadata filter:

```json
{
  "language": { "$eq": "en" },
  "is_active": { "$eq": true }
}
```

Add `"tags": { "$in": ["returns"] }` only when the intent implies a tag
scope; an empty tag filter must be omitted, not sent as `$in: []`.

2. Drop matches below the configured similarity threshold
   (`retrieval.min_similarity` in `client-config.json`) — Pinecone returns
   cosine scores directly.
3. Keyword search does not exist in a dense-only Pinecone index. Two
   supported options:
   - **Dense + sparse hybrid index** (Pinecone hybrid search): generate a
     sparse vector alongside the dense one and fuse with the same RRF
     logic as the SQL function, client-side in an n8n Code node.
   - **Dense-only with reranking:** query `topK: 30`, rerank to 5 with
     Cohere Rerank. Simpler, slightly weaker on exact-term queries
     (SKUs, order codes, error strings) — note this in the client proposal.
4. The reranked top 5 flow into generation exactly as in the Supabase
   path, with `title` + `url` from metadata forming the citations.

## Upsert and deletion rules (Workflow A, Pinecone branch)

- Batch upserts at 100 vectors per request, with the same retry and
  exponential-backoff policy as the Supabase path.
- Changed document: upsert the new chunk IDs first, then delete chunk IDs
  from the previous version that no longer exist
  (`{document_id}:{old_index}` for indexes beyond the new count). Never
  delete-then-upsert; a failed run must leave the old version searchable.
- Removed document: delete by metadata filter
  `{"document_id": {"$eq": "…"}}` inside the client's namespace, and mark
  the Postgres `documents` row `is_active = false` as usual.
- Failed documents go to the same `ingestion_errors` retry queue in
  Postgres; the queue and run statistics do not move to Pinecone.

## What you give up vs Supabase (state this in proposals)

- No single-SQL hybrid search; keyword quality depends on the sparse
  setup above.
- No RLS; isolation is namespace discipline plus API-key scoping.
- Two systems to keep in sync (Postgres documents ↔ Pinecone vectors);
  the `documents.content_hash` + deterministic vector IDs are the sync
  mechanism, and the weekly gap report includes a chunk-count
  reconciliation check.

## Migration between the two

Both directions are a re-embedding job, not a rewrite: Workflow A reads
`documents`, re-chunks, re-embeds and writes to the new store; Workflow
B's retrieval branch is a config switch (`vector_db: "supabase" |
"pinecone"` in `client-config.json`). Run the evaluation suite after any
migration and compare retrieval scores before switching live traffic.

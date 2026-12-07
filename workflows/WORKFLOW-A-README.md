# Workflow A — Knowledge Ingestion (n8n)

**File:** `n8n-workflow-a-knowledge-ingestion.json`  
**Targets:** n8n 1.70+ · Supabase Postgres 15+ with pgvector (migrations 001–006 applied)  
**Nodes:** 109 (105 functional + 4 sticky notes) · **Connections:** 167

Workflow A turns a client's knowledge — Google Drive files, Notion pages, website pages, help-center articles and manual uploads — into searchable, cited chunks in Supabase. It runs nightly, on demand, when Drive files change, and hourly for failed-document retries.

## How it works

```
Triggers (nightly 02:00 UTC · POST /ingest-now · Drive watchers · hourly retry · POST /ingest-upload)
  → Load client config (clients.config) → Start ingestion run
  → For each enabled source (sequential loop):
      Google Drive   list folder → download → extract (Docs/PDF/DOCX/TXT/CSV)
      Notion         search pages → blocks → Markdown (tables resolved)
      Website        sitemap (incl. sitemap index) → fetch pages → HTML to Markdown
      Help center    Zendesk articles / Shopify pages (paginated)
      Upload         PDF / DOCX / TXT / MD / CSV from the webhook
    → For each document:
        clean → SHA-256 hash → unchanged? touch + skip
                               → changed? upsert document (version + 1)
        → heading-aware chunking (500–800 tokens, 80 overlap, Title > Section prefix)
        → embeddings in batches of 100 (retry + exponential backoff)
        → upsert chunks → delete stale chunks → update run stats
  → Soft-delete documents that vanished from their source
  → Finish run (succeeded / partial / failed) → Slack summary
```

Every external call retries. Failures land in `ingestion_errors` with a Slack admin alert, and the run continues with the next document. A failed document keeps its old hash, so the next sync — or the hourly retry trigger — reprocesses it automatically.

## Setup (15 minutes)

1. **Database first.** Run `database/001` … `database/006` in the Supabase SQL editor (and `007` if you want the demo tenant).
2. **Import the workflow.** n8n → Workflows → Import from File → `n8n-workflow-a-knowledge-ingestion.json`.
3. **Reconnect credentials.** The JSON ships with placeholder credential IDs. Create and select:

   | Credential in workflow | Type | Used by |
   |---|---|---|
   | Supabase Postgres (Support Agent) | Postgres | all database nodes — use the Supabase **direct/pooler** connection string; the workflow connects as the service role and enforces `client_id` in every query |
   | OpenAI API (Bearer) | Header Auth | `Embed Chunks OpenAI` — header name `Authorization`, value `Bearer sk-...` |
   | Google Drive (Support Agent) | Google Drive OAuth2 | Drive watchers + Drive API calls |
   | Notion API (Bearer) | Header Auth | Notion calls — header `Authorization: Bearer secret_...` (internal integration token) |
   | Helpdesk API (Zendesk/Shopify) | Basic Auth | Zendesk: username `agent@store.com/token`, password = API token. Shopify: username = API key, password = Admin API access token |
   | Slack (Support Agent) | Slack API | admin alerts + run summary |
   | Ingestion Webhook Key | Header Auth | both webhooks — pick a long random value; callers send it as the header you configure (default header name in examples: `x-api-key`) |

4. **Environment variable.** Set `SUPPORT_AGENT_CLIENT_ID` to the client's UUID from the `clients` table. Schedule and Drive-trigger runs use it; webhooks may override it per call with `client_id` in the body.
5. **Drive watcher folder.** In both Drive trigger nodes, replace `REPLACE_WITH_DRIVE_FOLDER_ID` with the knowledge folder ID. (Triggers run before config loads, so this one value lives on the trigger nodes — everything else is config.)
6. **Client config.** Set `clients.config` for the tenant (the operator-facing file is `client-config.json`, Deliverable 8; the ingestion workflow syncs it into this column). Minimum to enable sources:

   ```json
   {
     "slack_admin_channel": "#support-admin",
     "slack_summary_channel": "#support-admin",
     "sources": {
       "google_drive": { "enabled": true, "folder_id": "YOUR_FOLDER_ID" },
       "notion": { "enabled": true },
       "website": { "enabled": true, "sitemap_url": "https://store.example.com/sitemap.xml", "max_pages": 500 },
       "help_center": { "enabled": true, "provider": "zendesk", "zendesk_subdomain": "yourstore" },
       "upload": { "enabled": true }
     }
   }
   ```

   For Shopify help pages use `"provider": "shopify", "shopify_store": "yourstore"`. A `custom_url` under `help_center` overrides the built-in endpoints.

7. **Activate the workflow.** Webhook URLs become live on activation.

## Configuration reference (all optional, defaults shown)

| Key | Default | Meaning |
|---|---|---|
| `default_language` | `en` | Fallback when language detection is unsure |
| `embedding_model` | `text-embedding-3-small` | Must produce 1536-dimension vectors for this schema |
| `embedding_price_per_1m_tokens_usd` | `0.02` | Used for per-run cost logging |
| `chunk_target_tokens` | `650` | Soft chunk size target |
| `chunk_max_tokens` | `800` | Hard chunk ceiling |
| `chunk_overlap_tokens` | `80` | Overlap carried between consecutive chunks |
| `embedding_batch_size` | `100` | Chunks per embeddings API call (loop batch size) |
| `embedding_max_retries` | `5` | Embedding retries before the document is queued as failed |
| `sources.website.max_pages` | `500` | Sitemap page cap per run |
| `sources.website.exclude_patterns` | `["/cart","/checkout","/account"]` | URL substrings to skip |

## Trigger reference

| Trigger | When | Notes |
|---|---|---|
| Schedule Nightly Sync | 02:00 UTC daily | Full re-sync; only changed documents are re-embedded |
| `POST /webhook/ingest-now` | On demand | Body: `client_id`, optional `source_filter` (`google_drive`, `notion`, `website`, `help_center`), `requested_by`. Responds immediately; completion is reported in Slack and `ingestion_runs` |
| Drive watchers | File created / updated in the watched folder | Starts a Drive-source sync for the env-configured client |
| Schedule Hourly Retry | :15 every hour | Reprocesses due `ingestion_errors` (max 5 retries per document) |
| `POST /webhook/ingest-upload` | Manual file upload | Multipart form: file field named `data`, plus `client_id`, optional `title`, `url`, `tags` (comma-separated) |

## Change detection and versioning

- Each cleaned document is hashed (SHA-256 over normalized text). Same hash → the document is touched (`last_synced_at`) and skipped; no embedding cost.
- Changed hash → `documents.version` increments, chunks are re-embedded and upserted by `(document_id, chunk_index)`, and chunks beyond the new count are deleted. Old chunks stay searchable until the new embeddings succeed.
- Documents missing from a synced source are soft-deleted (`is_active = false`) at the end of the run. Uploads never soft-delete other sources' documents.
- Run statistics (seen / changed / skipped / removed / chunks / tokens / cost / errors) accumulate atomically in `ingestion_runs`.

## Design decisions worth knowing

- **Embeddings run over HTTP, not the LangChain Embeddings/Vector Store nodes.** Batching 100 chunks per call, exponential backoff (5s → 10s → 20s → 40s → 60s), dimension validation and per-run token/cost accounting all need main-flow control. The LangChain Vector Store node also cannot write this schema's chunk metadata (`client_id`, `section_path`, tags, tsvector). Workflow B uses the AI Agent nodes where they fit.
- **Chunking is a heading-aware recursive splitter in a Code node.** Sections follow the heading stack; oversized sections split on paragraph → line → sentence → word boundaries; every chunk is prefixed with `Title > Section > Subsection`. Token counts are estimated at ~4 chars/token for sizing; billing-grade token counts come from the embeddings API usage field.
- **DOCX is extracted without external services.** A Code node reads `word/document.xml` from the DOCX zip (central-directory parsing + inflate) and converts Heading styles to Markdown headings. PDF uses n8n's Extract From File node.
- **Notion tables are resolved.** Table blocks are fetched in a nested loop and replaced with Markdown tables; page state is held in workflow static data keyed by run + page.
- **HTML conversion preserves structure.** Scripts, navigation, headers, footers and forms are stripped; headings, lists, links, emphasis and tables become Markdown; common boilerplate lines (cookie banners, newsletter prompts) are dropped.

## Testing

`workflow-a-test-payloads.json` contains ready-to-send webhook examples and verification SQL. Suggested first test:

1. Enable only the `upload` source. Upload `knowledge-base-sample/` files (Deliverable 16) or any policy PDF via the curl example.
2. Check Slack for the run summary, then run the verification SQL: one `ingestion_runs` row `succeeded`, documents present, chunk count > 0, average chunk tokens between 300–800.
3. Upload the same file again → the run reports it as **skipped** (hash unchanged), 0 embedding cost.
4. Change one sentence and upload again → **changed**, document `version` increments.
5. Enable the website source with a small `max_pages` (for example 5) and repeat.

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Run aborts with "client_id not found" | `SUPPORT_AGENT_CLIENT_ID` unset or webhook body missing `client_id` | Set the env var or send `client_id`; confirm the row exists in `clients` |
| "No ingestion sources enabled" | All `sources.*.enabled` are false | Enable at least one source in `clients.config` |
| Drive list returns 0 files | Wrong folder ID, or the Drive credential lacks access to the folder | Check `sources.google_drive.folder_id` and share the folder with the connected Google account |
| Embedding dimension mismatch | `embedding_model` returns non-1536 vectors | Use a 1536-dimension model, or migrate `chunks.embedding` and re-embed everything |
| Documents re-embed every run | Source content changes every fetch (timestamps, rotating banners) | Exclude the volatile page, or clean it at the source; the hash is over cleaned text, so visible churn means real text churn |
| Notion pages missing | Integration not connected to the pages | In Notion, open each page/database → Connections → add the integration |
| Zendesk 401 | Basic Auth format wrong | Username must be `agent@email.com/token` with the API token as password |
| Slack alerts missing | Channel name or bot not in channel | Use the channel ID or invite the Slack app to the channel |

## Known limits (stated honestly)

- Website ingestion reads server-rendered HTML. JavaScript-only pages need a rendering proxy in front of the fetch step (out of scope for v1).
- Notion ingestion covers pages returned by search for the connected integration, one block level deep plus table rows; deeply nested child blocks (toggles inside toggles) are flattened only at the top level.
- Shopify help-center ingestion covers Pages. Blog articles can be added through `help_center.custom_url` pointing at an articles endpoint that returns the same `articles` shape, or ingested via the website sitemap source.
- Token estimates for chunk sizing are heuristic (~4 chars/token). The 800-token ceiling is therefore approximate; the evaluation suite (Deliverable 12) measures retrieval quality on the resulting chunks.
- This workflow has been validated structurally (JSON, connections, JS syntax, and unit tests of the chunker, HTML converter, CSV and DOCX extractors). It has not yet been run against live Drive/Notion/OpenAI credentials — that live test is part of client setup and the evaluation phase.

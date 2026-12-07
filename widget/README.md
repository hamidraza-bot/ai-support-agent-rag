# Chat Widget — Embeddable Support Chat

**Files:** `support-widget.js` (zero-dependency vanilla JS) · `support-widget.css` · `embed-snippet.html` · `demo.html`

The widget is the customer-facing face of Workflow B. It sends messages to the `/webhook/chat` endpoint, renders cited answers with a Sources list, collects per-answer thumbs feedback and end-of-chat CSAT stars, and surfaces human escalation with its ticket reference — all in the customer's language and direction (RTL-safe).

## Try it first (no backend needed)

Open `demo.html` in a browser. It runs the real widget against a built-in **mock responder** (clearly labeled DEMO) that simulates verified order lookup, cited returns answers, escalation and CSAT. Use it to evaluate the experience and to demo to clients before connecting a live backend. Mock data never mixes with real results: `mock: true` only exists in the demo config.

## Install (5 minutes)

1. Host `support-widget.js` and `support-widget.css` (your CDN, theme assets, or any static host) — or inline them for a zero-request embed.
2. Paste `embed-snippet.html` before `</body>` and replace the three `REPLACE_` values plus the CDN URLs.
   - **Shopify:** Online Store → Themes → Edit code → `theme.liquid`, before `</body>`.
   - **WooCommerce / WordPress:** a header/footer scripts plugin, or your child theme's `footer.php`.
   - **Any site / SaaS app:** your base template or app shell.
3. In n8n, ensure Workflow B is active and its `/chat` + `/chat/feedback` webhooks use the same header-auth key as `apiKey` here.
4. Allow your storefront origin in n8n's CORS settings for webhooks (`N8N_CORS_ALLOW_ORIGIN` or your reverse proxy) so the browser can call the endpoints.

## Configuration

Set `window.SupportAgentConfig` before loading the script. Widget-related keys mirror the `widget` block in `config/client-config.json`:

| Key | Default | Purpose |
|---|---|---|
| `apiBaseUrl` | — (required) | n8n base URL, no trailing slash |
| `clientId` | — (required) | Tenant UUID from the `clients` table |
| `apiKey` | `''` | Webhook header-auth key sent as `x-api-key` |
| `companyName` | `Support` | Header title |
| `primaryColor` | `#0f766e` | Brand color (CSS variable; dark mode auto-adapts surfaces) |
| `position` | `bottom-right` | `bottom-right` \| `bottom-left` |
| `greeting` | generic | First assistant message |
| `launcherLabel` | `Chat with us` | Launcher button text |
| `suggestedQuestions` | `[]` | Starter chips (also where "Talk to a human" appears) |
| `showSources` | `true` | Render the Sources list under cited answers |
| `csatEnabled` | `true` | Star rating on End chat / after escalation |
| `collectEmail` | `false` | Show name/email pre-chat form (helps human follow-up) |
| `privacyUrl` | `''` | Footer privacy link |
| `locale` | `''` | Force a reply language (otherwise auto-detected server-side) |
| `mock` | `false` | Demo responder — **never enable in production** |

Programmatic control: `SupportAgent.open()`, `SupportAgent.close()`, `SupportAgent.send('text')`.

## API contract (Workflow B)

`POST {apiBaseUrl}/webhook/chat`

```json
{ "client_id": "...", "session_id": "web-...", "conversation_id": "...",
  "name": "Ayesha", "email": "ayesha@example.com", "message": "Where is my order?" }
```

Response: `{ conversation_id, reply, citations: [{n, title, url}], language, decision, message_id, actions: { feedback, talk_to_human } }`. The widget renders `[n]` markers as superscript anchors into the Sources list, shows thumbs feedback when `message_id` is present, offers "Talk to a human" when `actions.talk_to_human` is true, and shows the escalation banner + CSAT when `decision` is `escalated`.

`POST {apiBaseUrl}/webhook/chat/feedback` — thumbs: `{ rating_type: "thumbs", thumbs_value: "up|down", message_id }`; CSAT: `{ rating_type: "csat", csat_value: 1-5, comment }`. Both carry `client_id` + `conversation_id`.

## Behavior details

- **Session persistence:** session ID, conversation ID and the last 40 messages persist in `localStorage`, so a page reload restores the conversation. Server-side memory (Workflow B) remains the source of truth.
- **Resilience:** network failures retry twice with exponential backoff (0.5s → 1s → 2s, capped 8s), then show an inline error with a Retry button. The customer's typed message is never lost.
- **Safety:** all rendered text is HTML-escaped before a minimal markdown pass (bold, italic, code, https links, lists). Citation links and source URLs are attribute-escaped. A `<script>` payload in a message renders as inert text (covered by tests).
- **Accessibility:** `role="log"` live region, labeled controls, focus moves into the composer on open, `Esc` closes and returns focus, visible focus rings, `prefers-reduced-motion` honored.
- **Mobile:** full-screen panel under 640px, `100dvh` sizing so the composer stays above the keyboard, 92% bubble width.
- **Dark mode:** follows `prefers-color-scheme`; brand color stays yours.

## Security notes (read before production)

- The `apiKey` is visible in page source — treat it as a **public widget key**, not a secret. It identifies the tenant and enables rate limiting; it must not grant anything beyond the chat/feedback webhooks. Use a dedicated webhook credential for the widget, separate from admin keys.
- Enforce abuse controls server-side: Workflow B already rate-limits per customer identity; add origin allowlisting at your proxy/n8n CORS layer and consider a WAF rule on `/webhook/chat`.
- Order data protection does not depend on the widget: `lookup_order` verifies order number + checkout email in code before revealing anything.

## Testing checklist

1. Demo: open `demo.html` → order flow (asks verification, then answers with Sources) → thumbs → Talk to a human → banner + ticket ref → CSAT stars → reload restores history.
2. Live: point the snippet at your n8n, ask a question your knowledge base covers (expect citations), one it doesn't (expect honest escalation), and an injection attempt (expect a safe refusal).
3. Phone: open the storefront on a real phone; panel is full-screen, composer stays visible with the keyboard open, sources are tappable.
4. Kill the network mid-send (airplane mode): inline error + Retry appears; restore network and retry succeeds.

## Known limits (stated honestly)

- Replies are request/response (typing indicator while waiting). True token streaming needs an SSE proxy in front of n8n — noted as an add-on path in Deliverable 15.
- No file/image upload in v1 (WhatsApp media handling is likewise an add-on).
- Verified with unit tests (markdown/XSS/citations/payloads) and DOM flow tests (open → verify → cited answer → feedback → escalation → CSAT → persistence). Live-backend and real-device checks belong to client setup.

# AI Support Agent — Live Landing Page + Demo (Vercel)

Next.js landing page with a **working live demo** of the AI Customer Support Agent (RAG):
grounded cited answers from sample store knowledge, code-verified order lookup demo,
prompt-injection blocking, and human-escalation tickets — the same safety logic as the
production n8n system in this repo.

## Deploy on Vercel (2 minutes)

1. Go to https://vercel.com/new and sign in with GitHub.
2. Import the repository **hamidraza-bot/ai-support-agent-rag**.
3. Set **Root Directory** to `vercel-app` (Framework preset: Next.js — auto-detected).
4. (Optional, recommended) Add environment variable `OPENAI_API_KEY` with your OpenAI key
   to enable full AI-generated grounded answers. Without it, the demo still works
   extractively from the knowledge base ("demo mode" badge in the chat header).
5. Click **Deploy**. Your live URL appears in ~1 minute.

## Local development

```bash
cd vercel-app
npm install
npm run dev
```

## How the demo API works (`/api/chat`)

1. **Safety filter** — prompt-injection patterns blocked before anything else.
2. **Escalation** — human/legal/angry/refund-decision requests create a ticket response.
3. **Order lookup** — requires order number + checkout email, compared in code
   (demo orders: 1042/1043 → demo@example.com, 1044 → sara@example.com).
4. **Grounded answer** — keyword retrieval over `lib/knowledge.json` (13 chunks from the
   sample Demo Store knowledge); with `OPENAI_API_KEY` set, an LLM writes the answer
   strictly from retrieved chunks with `[n]` citations; without a key, the answer is
   composed extractively from the top chunks. No relevant knowledge → honest
   "I don't know" + ticket, never a guess.

Production deployments use the full n8n + Supabase system in this repository
(see `docs/SETUP.md`).

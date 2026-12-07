#!/usr/bin/env node
/**
 * Streaming SSE proxy (premium add-on).
 *
 * Sits between the chat widget and Workflow B. The widget gets instant
 * feedback (status events) and then the verified answer streamed
 * sentence-by-sentence, so perceived latency drops from ~7s to <1s
 * even though the full grounded pipeline still runs before any answer
 * text is released. That ordering is deliberate: streaming unverified
 * tokens would bypass the groundedness gate.
 *
 * Events (text/event-stream):
 *   event: status   data: {"stage":"received"|"searching"|"writing"}
 *   event: token    data: {"text":"..."}          (answer chunks)
 *   event: meta     data: {"conversation_id":...,"citations":[...],"decision":...}
 *   event: done     data: {}
 *   event: error    data: {"message":"..."}
 *
 * Run:  AGENT_CHAT_URL=https://your-n8n/webhook/chat node server.js
 * Env:  PORT (default 8787), CHUNK_DELAY_MS (default 60), CORS_ORIGIN (*)
 */
'use strict';

const http = require('http');

const PORT = parseInt(process.env.PORT || '8787', 10);
const AGENT_CHAT_URL = process.env.AGENT_CHAT_URL || '';
const CHUNK_DELAY_MS = parseInt(process.env.CHUNK_DELAY_MS || '60', 10);
const CORS_ORIGIN = process.env.CORS_ORIGIN || '*';

function splitIntoChunks(text) {
  const sentences = String(text || '').match(/[^.!?\n]+[.!?]+["')\]]*\s*|\n+|[^.!?\n]+$/g) || [String(text || '')];
  const chunks = [];
  for (const s of sentences) {
    if (s.length <= 120) { chunks.push(s); continue; }
    const words = s.split(/(\s+)/);
    let buf = '';
    for (const w of words) {
      if ((buf + w).length > 120 && buf) { chunks.push(buf); buf = w; }
      else buf += w;
    }
    if (buf) chunks.push(buf);
  }
  return chunks.filter(c => c.length > 0);
}

function sse(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function callAgent(payload) {
  const res = await fetch(AGENT_CHAT_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(`agent responded ${res.status}`);
  return res.json();
}

function createServer(agentFn) {
  const ask = agentFn || callAgent;
  return http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', CORS_ORIGIN);
    res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, upstream: Boolean(AGENT_CHAT_URL) }));
      return;
    }
    if (req.method !== 'POST' || !req.url.startsWith('/chat/stream')) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'not found' }));
      return;
    }

    let body = '';
    req.on('data', c => { body += c; if (body.length > 1e6) req.destroy(); });
    req.on('end', async () => {
      let payload;
      try { payload = JSON.parse(body || '{}'); }
      catch { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid json' })); return; }

      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      });
      sse(res, 'status', { stage: 'received' });
      sse(res, 'status', { stage: 'searching' });
      try {
        const answer = await ask(payload);
        sse(res, 'status', { stage: 'writing' });
        for (const chunk of splitIntoChunks(answer.reply || '')) {
          sse(res, 'token', { text: chunk });
          if (CHUNK_DELAY_MS > 0) await sleep(CHUNK_DELAY_MS);
        }
        sse(res, 'meta', {
          conversation_id: answer.conversation_id || null,
          message_id: answer.message_id || null,
          citations: answer.citations || [],
          decision: answer.decision || 'answered',
          language: answer.language || 'en'
        });
        sse(res, 'done', {});
      } catch (err) {
        sse(res, 'error', { message: 'The assistant is unavailable right now. Please try again in a moment.' });
        sse(res, 'done', {});
      }
      res.end();
    });
  });
}

if (require.main === module) {
  if (!AGENT_CHAT_URL) {
    console.error('AGENT_CHAT_URL is required (Workflow B /chat webhook URL)');
    process.exit(1);
  }
  createServer().listen(PORT, () => console.log(`streaming proxy on :${PORT} -> ${AGENT_CHAT_URL}`));
}

module.exports = { createServer, splitIntoChunks };

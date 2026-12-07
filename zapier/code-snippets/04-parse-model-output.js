// AI Customer Support Agent (RAG) — Code by Zapier step
// Paste into a "Code by Zapier" (JavaScript) action. Map the input fields
// named below from previous Zap steps. Logic is identical to the n8n build.

// Inputs: model_text (raw LLM output), mode ("intent" | "groundedness" | "reply"),
// chunks_json (for reply mode: JSON array of {n,title,url,chunk_id})
function parseModelJson(text) {
  const raw = String(text || '');
  try { return JSON.parse(raw); } catch (e) {}
  const m = raw.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch (e) {} }
  return null;
}

function parseCitations(reply, sources) {
  const used = new Set();
  const markers = [...String(reply || '').matchAll(/\[(\d+)\]/g)].map(m => parseInt(m[1], 10));
  const citations = [];
  for (const n of markers) {
    if (used.has(n)) continue;
    used.add(n);
    const src = (sources || [])[n - 1];
    if (src) citations.push({ marker: n, document_id: src.document_id, chunk_id: src.chunk_id,
      title: src.title, url: src.url });
  }
  return citations;
}

const text = String(inputData.model_text || '');
if (inputData.mode === 'intent') {
  const parsed = parseModelJson(text) || {};
  const intents = ['faq','order_status','refund_return','billing','technical_issue','complaint','sales_question','human_request','smalltalk','out_of_scope'];
  output = [{
    intent: intents.includes(parsed.intent) ? parsed.intent : 'faq',
    confidence: Math.max(0, Math.min(1, Number(parsed.confidence) || 0.3)),
    sentiment: parsed.sentiment || 'neutral',
    urgency: parsed.urgency || 'normal',
    language: parsed.language || 'en',
    needs_knowledge: parsed.needs_knowledge !== false,
    refund_amount: parsed.refund_amount || '',
    order_number: parsed.order_number || '',
    email: parsed.email || ''
  }];
} else if (inputData.mode === 'groundedness') {
  const parsed = parseModelJson(text) || {};
  output = [{
    passed: parsed.passed === true,
    unsupported_claims: (parsed.unsupported_claims || []).join(' | '),
    confidence: Number(parsed.confidence) || 0
  }];
} else {
  const chunks = JSON.parse(inputData.chunks_json || '[]');
  const citations = parseCitations(text, chunks);
  output = [{ reply: text, citations_json: JSON.stringify(citations), citation_count: citations.length }];
}

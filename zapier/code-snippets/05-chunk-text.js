// AI Customer Support Agent (RAG) — Code by Zapier step
// Paste into a "Code by Zapier" (JavaScript) action. Map the input fields
// named below from previous Zap steps. Logic is identical to the n8n build.

// Inputs: text (document plain text), title, target_tokens (default 650),
// max_tokens (default 800), overlap_tokens (default 80)
// Output: one item per chunk (use with Looping by Zapier or a sub-Zap).
// Heading-aware: markdown #/## headings start new sections; chunks carry a
// "Title > Section" prefix like the n8n ingestion workflow.
const target = Number(inputData.target_tokens) || 650;
const max = Number(inputData.max_tokens) || 800;
const overlap = Number(inputData.overlap_tokens) || 80;
const title = String(inputData.title || 'Untitled');
const estTokens = (s) => Math.ceil(String(s).length / 4);

function splitSentences(text) {
  return String(text).match(/[^.!?]+[.!?]+\s*|[^.!?]+$/g) || [text];
}
function chunkSection(sectionTitle, body) {
  const prefix = title + (sectionTitle ? ' > ' + sectionTitle : '');
  const paragraphs = body.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean);
  const units = [];
  for (const p of paragraphs) {
    if (estTokens(p) <= max) units.push(p);
    else for (const s of splitSentences(p)) units.push(s.trim());
  }
  const chunks = [];
  let current = [], currentTokens = 0;
  const flush = () => {
    if (!current.length) return;
    chunks.push(prefix + '\n\n' + current.join('\n\n'));
    const tail = current.join(' ').slice(-overlap * 4);
    current = tail ? [tail] : [];
    currentTokens = estTokens(current.join(' '));
  };
  for (const u of units) {
    const t = estTokens(u);
    if (currentTokens + t > target && current.length) flush();
    current.push(u); currentTokens += t;
    if (currentTokens >= max) flush();
  }
  if (current.length) chunks.push(prefix + '\n\n' + current.join('\n\n'));
  return chunks;
}

const sections = [];
let currentTitle = '', currentBody = [];
for (const line of String(inputData.text || '').split('\n')) {
  const h = line.match(/^#{1,3}\s+(.*)$/);
  if (h) { sections.push([currentTitle, currentBody.join('\n')]); currentTitle = h[1].trim(); currentBody = []; }
  else currentBody.push(line);
}
sections.push([currentTitle, currentBody.join('\n')]);

output = [];
let index = 0;
for (const [sectionTitle, body] of sections) {
  if (!body.trim()) continue;
  for (const content of chunkSection(sectionTitle, body)) {
    output.push({ chunk_index: index++, content, token_count: estTokens(content), section: sectionTitle });
  }
}

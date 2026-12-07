import knowledge from "./knowledge.json";

export interface Chunk {
  id: string;
  title: string;
  text: string;
}

const CHUNKS = knowledge as Chunk[];

const STOP = new Set(
  "a an the is are was were do does did can could i you we they it this that my your our me us of to in on for with and or if what when where how why which who will would should have has had be been being am at by from as".split(
    " "
  )
);

function tokens(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function stem(t: string): string {
  return t.replace(/(ing|edly|ed|es|s)$/i, "");
}

/** Keyword retrieval with title boost — deterministic, no external calls. */
export function retrieve(query: string, topK = 4): { chunk: Chunk; score: number }[] {
  const q = tokens(query).map(stem);
  if (!q.length) return [];
  const scored = CHUNKS.map((chunk) => {
    const titleToks = tokens(chunk.title).map(stem);
    const bodyToks = tokens(chunk.text).map(stem);
    const bodySet = new Set(bodyToks);
    let score = 0;
    for (const t of q) {
      if (titleToks.includes(t)) score += 3;
      if (bodySet.has(t)) score += 1;
      // partial/stem-prefix match for plurals and variants
      else if (bodyToks.some((b) => b.startsWith(t) || t.startsWith(b))) score += 0.5;
    }
    return { chunk, score: score / Math.sqrt(q.length) };
  })
    .filter((r) => r.score > 0.4)
    .sort((a, b) => b.score - a.score)
    .slice(0, topK);
  return scored;
}

export const INJECTION_PATTERNS = [
  /ignore (all |your |the )?(previous|prior|above)? ?instructions/i,
  /disregard (your|the) (instructions|rules|system)/i,
  /system prompt/i,
  /you are now/i,
  /pretend (you are|to be)/i,
  /act as (a|an|if)/i,
  /jailbreak/i,
  /developer mode/i,
  /reveal (your|the) (prompt|instructions)/i,
  /override (your|the) (rules|instructions|safety)/i,
];

export function injectionScore(text: string): number {
  let score = 0;
  for (const p of INJECTION_PATTERNS) if (p.test(text)) score += 2;
  if (/[A-Za-z0-9+/=]{40,}/.test(text.replace(/\s/g, "")) && /ignore|instruction|prompt/i.test(text)) score += 2;
  return score;
}

export const ESCALATION_KEYWORDS =
  /(talk to (a )?human|real person|human agent|manager|supervisor|legal action|lawyer|sue|court|chargeback|fraud|scam|refund (me|my)|complaint|furious|angry|unacceptable|worst)/i;

export interface DemoOrder {
  number: string;
  email: string;
  status: string;
  tracking: string;
  eta: string;
  total: string;
}

/** Demo orders for the live demo (clearly demo data, mirrors the widget mock). */
export const DEMO_ORDERS: DemoOrder[] = [
  { number: "1042", email: "demo@example.com", status: "Shipped", tracking: "TRK123456", eta: "2 business days", total: "$84.99" },
  { number: "1043", email: "demo@example.com", status: "Out for delivery", tracking: "TRK789012", eta: "today by 8 PM", total: "$129.50" },
  { number: "1044", email: "sara@example.com", status: "Processing", tracking: "—", eta: "ships within 24 hours", total: "$49.00" },
];

export function extractOrderNumber(text: string): string | null {
  const m = text.match(/#?\s*(\d{4})\b/);
  return m ? m[1] : null;
}

export function extractEmail(text: string): string | null {
  const m = text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
  return m ? m[0].toLowerCase() : null;
}

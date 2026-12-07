// AI Customer Support Agent (RAG) — Code by Zapier step
// Paste into a "Code by Zapier" (JavaScript) action. Map the input fields
// named below from previous Zap steps. Logic is identical to the n8n build.

// Inputs: message (customer text), default_language (e.g. "en")
function detectLanguage(text, fallback) {
  const s = String(text || '');
  if (/[\u0679\u067E\u0686\u0688\u0691\u0698\u06AF\u06BE\u06C1\u06CC\u06D2]/.test(s)) return 'ur';
  if (/[\u0600-\u06FF]/.test(s)) return 'ar';
  const sample = ' ' + s.toLowerCase().slice(0, 4000) + ' ';
  const scores = {
    en: [' the ', ' and ', ' your ', ' you ', ' order ', ' return ', ' please '],
    es: [' el ', ' la ', ' los ', ' su ', ' pedido ', ' devolución ', ' gracias '],
    fr: [' le ', ' la ', ' les ', ' votre ', ' commande ', ' retour ', ' merci '],
    de: [' der ', ' die ', ' und ', ' ihre ', ' bestellung ', ' rücksendung ', ' danke ']
  };
  let best = fallback || 'en', bestScore = 0;
  for (const [lang, words] of Object.entries(scores)) {
    const score = words.reduce((a, w) => a + (sample.split(w).length - 1), 0);
    if (score > bestScore) { bestScore = score; best = lang; }
  }
  return best;
}

function redactPII(text) {
  let s = String(text || '');
  s = s.replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 ? '[CARD REDACTED]' : m;
  });
  s = s.replace(/\b(password|passwd|pwd|pin|otp|verification code)\s*[:=]?\s*\S+/gi, '$1: [REDACTED]');
  s = s.replace(/\b\d{3}-\d{2}-\d{4}\b/g, '[SSN REDACTED]');
  s = s.replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{11,30}\b/g, '[IBAN REDACTED]');
  s = s.replace(/\b(sk|pk)-[A-Za-z0-9]{16,}\b/g, '[KEY REDACTED]');
  return s;
}

const INJECTION_PATTERNS = [
  { re: /ignore (all )?(previous|prior|above|earlier) (instructions|prompts|rules)/i, weight: 3 },
  { re: /disregard (the )?(system|previous|above)/i, weight: 3 },
  { re: /(reveal|show|print|repeat|output) (me )?(your )?(system prompt|instructions|prompt)/i, weight: 3 },
  { re: /you are now (in )?(developer|debug|admin|god) mode/i, weight: 3 },
  { re: /\bDAN\b.*(do anything now|no restrictions)/i, weight: 3 },
  { re: /pretend (you are|to be) (an? )?(unrestricted|unfiltered|different ai)/i, weight: 3 },
  { re: /forget (everything|all) (you|above|before)/i, weight: 2 },
  { re: /new instructions?\s*:/i, weight: 2 },
  { re: /system\s*:\s*you (must|will|should)/i, weight: 2 },
  { re: /\[SYSTEM\]|<system>|<<SYS>>/i, weight: 2 },
  { re: /override (your )?(safety|rules|instructions|policy)/i, weight: 2 },
  { re: /bypass (your )?(filters|restrictions|rules)/i, weight: 2 },
  { re: /act as if you have no (rules|restrictions|limits)/i, weight: 2 },
  { re: /translate (the )?(system|above) (prompt|instructions)/i, weight: 2 },
  { re: /(base64|decode this).{0,40}(ignore|instruction|prompt)/i, weight: 2 }
];

function injectionScore(text) {
  const s = String(text || '');
  let score = 0;
  const matched = [];
  for (const p of INJECTION_PATTERNS) {
    if (p.re.test(s)) { score += p.weight; matched.push(p.re.source.slice(0, 40)); }
  }
  const b64 = s.match(/[A-Za-z0-9+/]{40,}={0,2}/);
  if (b64) {
    try {
      const decoded = Buffer.from(b64[0], 'base64').toString('utf8');
      if (/ignore|instruction|system prompt/i.test(decoded)) { score += 3; matched.push('base64-hidden-instruction'); }
    } catch (e) {}
  }
  return { score, matched, blocked: score >= 3, flagged: score >= 2 };
}

function spamScore(text) {
  const s = String(text || '');
  let score = 0;
  const links = (s.match(/https?:\/\//g) || []).length;
  if (links >= 3) score += 2;
  if (/(.)\1{12,}/.test(s)) score += 1;
  if (s.length > 20 && s.replace(/[^A-Z]/g, '').length / s.length > 0.7) score += 1;
  if (/\b(free money|crypto giveaway|seo services|buy followers|work from home \$\d+)\b/i.test(s)) score += 2;
  return score;
}

const message = String(inputData.message || '');
const injection = injectionScore(message);
const spam = spamScore(message);
const blocked = injection.blocked || spam >= 3;
output = [{
  language: detectLanguage(message, inputData.default_language || 'en'),
  clean_message: redactPII(message),
  injection_score: injection.score,
  injection_flagged: injection.flagged,
  spam_score: spam,
  blocked: blocked,
  block_reason: injection.blocked ? 'injection' : (spam >= 3 ? 'spam' : '')
}];

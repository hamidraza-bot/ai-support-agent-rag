// AI Customer Support Agent (RAG) — Code by Zapier step
// Paste into a "Code by Zapier" (JavaScript) action. Map the input fields
// named below from previous Zap steps. Logic is identical to the n8n build.

// Inputs: intent, intent_confidence, sentiment, message, groundedness_passed
// ("true"/"false"), groundedness_failed_twice, best_relevance (0-1),
// has_context ("true"/"false"), refund_amount, is_vip, repeat_count,
// agent_requested_escalation, min_relevance, low_intent_confidence,
// refund_limit, repeat_limit, escalate_on_negative
const LEGAL_SAFETY_KEYWORDS = [
  'lawyer', 'attorney', 'legal action', 'sue you', 'court', 'chargeback', 'dispute the charge',
  'fraud', 'scam', 'police', 'consumer protection', 'regulator', 'data breach', 'gdpr complaint',
  'allergic reaction', 'injured', 'hospital', 'unsafe', 'recall', 'choking', 'fire hazard'
];

function evaluateEscalation(ctx, cfg) {
  const esc = (cfg && cfg.escalation) || {};
  const reasons = [];
  let priority = 'normal';
  const msg = String(ctx.message || '').toLowerCase();
  if (ctx.intent === 'human_request') reasons.push('human_requested');
  if (ctx.groundedness_failed_twice) reasons.push('groundedness_failed');
  if (ctx.needs_knowledge && ctx.top_score != null && ctx.top_score < (esc.min_relevance != null ? esc.min_relevance : 0.35))
    reasons.push('low_retrieval_score');
  if (ctx.needs_knowledge && !ctx.has_context) reasons.push('no_relevant_context');
  if (esc.escalate_on_negative !== false && (ctx.sentiment === 'angry' || ctx.sentiment === 'negative'))
    reasons.push('negative_sentiment');
  if (ctx.is_vip) reasons.push('vip_customer');
  if (LEGAL_SAFETY_KEYWORDS.some(k => msg.includes(k))) { reasons.push('legal_safety_payment'); priority = 'high'; }
  if ((ctx.repeat_count || 0) >= (esc.repeat_limit || 3)) reasons.push('repeated_issue');
  if (ctx.refund_amount != null && ctx.refund_amount > (esc.refund_limit != null ? esc.refund_limit : 100)) {
    reasons.push('refund_above_limit'); priority = 'high';
  }
  if (ctx.intent_confidence != null && ctx.intent_confidence < (esc.low_intent_confidence != null ? esc.low_intent_confidence : 0.55)
      && ctx.intent !== 'smalltalk') reasons.push('low_intent_confidence');
  if (ctx.agent_requested_escalation) reasons.push('human_requested');
  if (ctx.sentiment === 'angry') priority = 'high';
  if (reasons.includes('legal_safety_payment')) priority = 'urgent';
  return { should_escalate: reasons.length > 0, reasons: [...new Set(reasons)], priority };
}

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const bool = (v) => v === true || v === 'true';
const decision = evaluateEscalation({
  intent: inputData.intent || 'faq',
  intent_confidence: num(inputData.intent_confidence, 0),
  sentiment: inputData.sentiment || 'neutral',
  message: inputData.message || '',
  groundedness_failed_twice: bool(inputData.groundedness_failed_twice) || !bool(inputData.groundedness_passed),
  needs_knowledge: bool(inputData.needs_knowledge),
  top_score: num(inputData.best_relevance, 0),
  has_context: bool(inputData.has_context),
  refund_amount: num(inputData.refund_amount, 0),
  is_vip: bool(inputData.is_vip),
  repeat_count: num(inputData.repeat_count, 0),
  agent_requested_escalation: bool(inputData.agent_requested_escalation)
}, { escalation: {
  min_relevance: num(inputData.min_relevance, 0.35),
  low_intent_confidence: num(inputData.low_intent_confidence, 0.55),
  refund_limit: num(inputData.refund_limit, 100),
  repeat_limit: num(inputData.repeat_limit, 3),
  escalate_on_negative: bool(inputData.escalate_on_negative)
} });
output = [{
  escalate: decision.should_escalate,
  reasons: decision.reasons.join(','),
  priority: decision.priority,
  decision: decision.should_escalate ? 'escalated' : 'answered'
}];

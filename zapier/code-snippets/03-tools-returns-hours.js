// AI Customer Support Agent (RAG) — Code by Zapier step
// Paste into a "Code by Zapier" (JavaScript) action. Map the input fields
// named below from previous Zap steps. Logic is identical to the n8n build.

// Inputs: tool ("returns" or "hours"), plus tool fields:
//  returns: days_since_delivery, category, final_sale, customer_damaged,
//           window_days, excluded_categories (comma list), refund_method,
//           restocking_fee_percent
//  hours: timezone, business_hours_json (from client config)
function checkReturnEligibility(input, rules) {
  const r = rules || {};
  const windowDays = r.window_days != null ? r.window_days : 30;
  const excluded = (r.excluded_categories || ['final_sale', 'hygiene', 'gift_card', 'digital']).map(x => String(x).toLowerCase());
  const reasons = [];
  let eligible = true;
  const days = input.days_since_delivery;
  if (days == null || isNaN(days)) { eligible = false; reasons.push('delivery_date_unknown'); }
  else if (days > windowDays) { eligible = false; reasons.push('outside_' + windowDays + '_day_window'); }
  if (input.category && excluded.includes(String(input.category).toLowerCase())) {
    eligible = false; reasons.push('excluded_category');
  }
  if (input.final_sale) { eligible = false; reasons.push('final_sale'); }
  if (input.condition && String(input.condition).toLowerCase() === 'damaged_by_customer') {
    eligible = false; reasons.push('customer_damage');
  }
  const refundMethod = r.refund_method || 'original_payment_method';
  const fee = r.restocking_fee_percent || 0;
  return { eligible, reasons, window_days: windowDays,
    refund_method: eligible ? refundMethod : null,
    restocking_fee_percent: eligible ? fee : null,
    next_step: eligible ? 'start_return' : 'escalate_to_human' };
}

function businessHoursStatus(hours, timezone, nowDate) {
  const now = nowDate || new Date();
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', weekday: 'short',
    hour: '2-digit', minute: '2-digit', hour12: false });
  const parts = Object.fromEntries(fmt.formatToParts(now).map(p => [p.type, p.value]));
  const dayMap = { Sun: 'sun', Mon: 'mon', Tue: 'tue', Wed: 'wed', Thu: 'thu', Fri: 'fri', Sat: 'sat' };
  const day = dayMap[parts.weekday];
  const minutes = parseInt(parts.hour, 10) * 60 + parseInt(parts.minute, 10);
  const today = (hours || {})[day];
  const toMin = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
  let openNow = false;
  if (today && today.open && today.close) openNow = minutes >= toMin(today.open) && minutes < toMin(today.close);
  const order = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
  const labels = { sun: 'Sunday', mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday' };
  let nextOpen = null;
  if (!openNow) {
    const startIdx = order.indexOf(day);
    for (let i = 0; i < 8; i++) {
      const d = order[(startIdx + i) % 7];
      const h = (hours || {})[d];
      if (!h || !h.open) continue;
      if (i === 0 && minutes >= toMin(h.open)) continue;
      nextOpen = (i === 0 ? 'today' : i === 1 ? 'tomorrow' : labels[d]) + ' ' + h.open;
      break;
    }
  }
  const summary = order.filter(d => (hours || {})[d])
    .map(d => labels[d].slice(0, 3) + ' ' + hours[d].open + '–' + hours[d].close).join(', ');
  return { open_now: openNow, next_open: nextOpen, hours_summary: summary, timezone: timezone || 'UTC' };
}

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const bool = (v) => v === true || v === 'true';
if (inputData.tool === 'hours') {
  const hours = JSON.parse(inputData.business_hours_json || '{}');
  const status = businessHoursStatus(hours, inputData.timezone || 'UTC', new Date());
  output = [{ tool_result: JSON.stringify(status), open_now: status.open_now }];
} else {
  const result = checkReturnEligibility({
    days_since_delivery: num(inputData.days_since_delivery, 999),
    category: inputData.category || '',
    final_sale: bool(inputData.final_sale),
    customer_damaged: bool(inputData.customer_damaged)
  }, {
    window_days: num(inputData.window_days, 30),
    excluded_categories: String(inputData.excluded_categories || '').split(',').map(s => s.trim()).filter(Boolean),
    refund_method: inputData.refund_method || 'original_payment_method',
    restocking_fee_percent: num(inputData.restocking_fee_percent, 0)
  });
  output = [{ tool_result: JSON.stringify(result), eligible: result.eligible }];
}

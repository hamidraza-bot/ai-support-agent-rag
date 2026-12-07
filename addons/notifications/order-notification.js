/**
 * Proactive order notifications (premium add-on).
 *
 * Builds WhatsApp template-message payloads for order events
 * (shipped / out for delivery / delivered / delayed). Trigger from
 * Shopify/WooCommerce webhooks or a scheduled poll; every notification
 * invites a reply, and replies land in Workflow B with full context.
 *
 * WhatsApp requires pre-approved templates for business-initiated
 * messages outside the 24-hour window. Register these template names
 * in Meta Business Manager (or Twilio Content) before go-live:
 *   order_shipped, order_out_for_delivery, order_delivered, order_delayed
 */
'use strict';

const TEMPLATES = {
  shipped: {
    name: 'order_shipped',
    body: 'Good news {{1}}! Your order {{2}} has shipped. Track it here: {{3}} Reply to this message if you need anything.'
  },
  out_for_delivery: {
    name: 'order_out_for_delivery',
    body: 'Hi {{1}}, your order {{2}} is out for delivery today. Please keep your phone nearby.'
  },
  delivered: {
    name: 'order_delivered',
    body: 'Hi {{1}}, your order {{2}} was delivered. We hope you love it! Reply here if anything is wrong.'
  },
  delayed: {
    name: 'order_delayed',
    body: 'Hi {{1}}, sorry — your order {{2}} is delayed. New estimated delivery: {{3}}. Reply here and we will help.'
  }
};

/** Normalize a phone number to WhatsApp E.164 (digits only, with +). */
function normalizePhone(phone, defaultCountryCode = '1') {
  let digits = String(phone || '').replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits;
  digits = digits.replace(/^0+/, '');
  return '+' + defaultCountryCode + digits;
}

function firstName(name) {
  const n = String(name || '').trim().split(/\s+/)[0];
  return n || 'there';
}

/**
 * Build a Meta WhatsApp Cloud API template message payload.
 * event: { type, customerName, orderNumber, trackingUrl, eta, phone, language }
 */
function buildMetaTemplatePayload(event) {
  const tpl = TEMPLATES[event.type];
  if (!tpl) throw new Error(`unknown order event type: ${event.type}`);
  const params = [firstName(event.customerName), String(event.orderNumber || '')];
  if (event.type === 'shipped') params.push(event.trackingUrl || '');
  if (event.type === 'delayed') params.push(event.eta || 'soon');
  return {
    messaging_product: 'whatsapp',
    to: normalizePhone(event.phone, event.defaultCountryCode || '1').replace('+', ''),
    type: 'template',
    template: {
      name: tpl.name,
      language: { code: event.language || 'en_US' },
      components: [{
        type: 'body',
        parameters: params.map(text => ({ type: 'text', text: String(text) }))
      }]
    }
  };
}

/** Render the template body locally (previews, logs, SMS fallback). */
function renderTemplateText(event) {
  const tpl = TEMPLATES[event.type];
  if (!tpl) throw new Error(`unknown order event type: ${event.type}`);
  const params = [firstName(event.customerName), String(event.orderNumber || '')];
  if (event.type === 'shipped') params.push(event.trackingUrl || '');
  if (event.type === 'delayed') params.push(event.eta || 'soon');
  return tpl.body.replace(/\{\{(\d+)\}\}/g, (_, i) => params[Number(i) - 1] || '');
}

/** Map a Shopify fulfillment webhook body to a notification event. */
function fromShopifyFulfillment(body) {
  const f = body || {};
  const status = String(f.shipment_status || '').toLowerCase();
  const type = status === 'delivered' ? 'delivered'
    : status === 'out_for_delivery' ? 'out_for_delivery'
    : 'shipped';
  return {
    type,
    customerName: (f.destination && f.destination.first_name) || '',
    orderNumber: f.order_id ? `#${f.order_id}` : '',
    trackingUrl: (f.tracking_urls && f.tracking_urls[0]) || f.tracking_url || '',
    phone: (f.destination && f.destination.phone) || '',
    eta: f.estimated_delivery_at || ''
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { TEMPLATES, normalizePhone, buildMetaTemplatePayload, renderTemplateText, fromShopifyFulfillment };
}

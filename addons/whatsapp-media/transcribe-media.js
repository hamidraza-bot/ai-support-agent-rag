/**
 * WhatsApp media understanding (premium add-on).
 *
 * Turns WhatsApp voice notes and images into text the agent can act on:
 *   - voice notes  -> Whisper transcription (auto language detection)
 *   - images       -> vision-model description focused on support context
 *                     (damaged item, wrong product, error screenshot)
 *   - documents    -> routed to Workflow A ingestion as knowledge
 *
 * Integration point: Workflow B "Normalize Message" — when a WhatsApp
 * payload carries media, download it, run the matching builder below,
 * and set the normalized message text to the transcript/description
 * (prefixed so the agent and audit log know it came from media).
 *
 * Environment: OPENAI_API_KEY, META_WHATSAPP_TOKEN or Twilio credentials.
 */
'use strict';

const WHISPER_MODEL = 'whisper-1';
const VISION_MODEL = 'gpt-4o-mini';

/** Build the multipart fields for a Whisper transcription request. */
function buildWhisperRequest({ filename, languageHint } = {}) {
  const fields = { model: WHISPER_MODEL, response_format: 'json' };
  if (languageHint) fields.language = languageHint;
  return {
    url: 'https://api.openai.com/v1/audio/transcriptions',
    method: 'POST',
    contentType: 'multipart/form-data',
    fields,
    fileField: { name: 'file', filename: filename || 'voice-note.ogg' }
  };
}

/** Normalize a Whisper response into agent-ready text. */
function parseTranscription(whisperJson) {
  const text = ((whisperJson && whisperJson.text) || '').trim();
  return {
    ok: text.length > 0,
    text,
    language: (whisperJson && whisperJson.language) || null,
    messageForAgent: text ? `[Voice note transcript] ${text}` : ''
  };
}

/** Build a vision request describing a customer image for support use. */
function buildVisionRequest({ imageUrl, caption } = {}) {
  const system = [
    'You describe images sent by customers to a support agent.',
    'Describe only what is visible and relevant to support: the product,',
    'any damage or defect, error messages (transcribe them exactly),',
    'order labels or tracking numbers if legible.',
    'Never guess at details you cannot see. Never identify people.',
    'If the image is unrelated to support, say so in one sentence.'
  ].join(' ');
  const userText = caption
    ? `Customer caption: "${caption}". Describe the image for the support agent.`
    : 'Describe the image for the support agent.';
  return {
    url: 'https://api.openai.com/v1/chat/completions',
    method: 'POST',
    body: {
      model: VISION_MODEL,
      max_tokens: 400,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: [
          { type: 'text', text: userText },
          { type: 'image_url', image_url: { url: imageUrl } }
        ] }
      ]
    }
  };
}

function parseVisionDescription(chatJson) {
  const text = (((chatJson || {}).choices || [])[0] || {}).message?.content || '';
  const clean = String(text).trim();
  return {
    ok: clean.length > 0,
    text: clean,
    messageForAgent: clean ? `[Customer image] ${clean}` : ''
  };
}

/** Meta WhatsApp media download request (two-step: metadata, then binary). */
function buildMetaMediaRequests(mediaId, token) {
  return {
    metadata: {
      url: `https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`,
      method: 'GET',
      headers: { Authorization: `Bearer ${token}` }
    },
    downloadHeaders: { Authorization: `Bearer ${token}` },
    note: 'GET metadata returns a short-lived url; download it with the same Authorization header within 5 minutes.'
  };
}

/** Classify a normalized media payload into a handling route. */
function routeMedia({ mimeType } = {}) {
  const m = String(mimeType || '').toLowerCase();
  if (m.startsWith('audio/')) return 'transcribe';
  if (m.startsWith('image/')) return 'describe';
  if (m === 'application/pdf' || m.includes('document') || m.startsWith('text/')) return 'ingest';
  if (m.startsWith('video/')) return 'describe'; // extract a poster frame upstream
  return 'unsupported';
}

/** Customer-facing fallback when media cannot be processed. */
function mediaFallbackMessage(language) {
  const msgs = {
    en: "Thanks for sending that — I couldn't open the attachment. Could you describe the issue in a message, or send a photo?",
    ur: 'شکریہ، میں یہ فائل کھول نہیں سکا۔ براہ کرم مسئلہ لکھ کر بھیجیں یا تصویر بھیجیں۔',
    ar: 'شكرًا لإرسال ذلك — لم أتمكن من فتح المرفق. هل يمكنك وصف المشكلة في رسالة أو إرسال صورة؟',
    es: 'Gracias por enviarlo; no pude abrir el archivo. ¿Podrías describir el problema en un mensaje o enviar una foto?',
    fr: "Merci pour l'envoi — je n'ai pas pu ouvrir la pièce jointe. Pourriez-vous décrire le problème ou envoyer une photo ?",
    de: 'Danke für die Nachricht — ich konnte den Anhang nicht öffnen. Könntest du das Problem beschreiben oder ein Foto senden?'
  };
  return msgs[language] || msgs.en;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    buildWhisperRequest, parseTranscription, buildVisionRequest,
    parseVisionDescription, buildMetaMediaRequests, routeMedia, mediaFallbackMessage
  };
}

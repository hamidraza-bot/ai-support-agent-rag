/**
 * Voice channel webhook handler (premium add-on).
 *
 * Bridges Twilio Voice to the support agent: Twilio calls this webhook,
 * we answer with TwiML that greets the caller and gathers speech, send
 * the transcript to Workflow B's /chat endpoint, and speak the reply.
 * The same handler works behind an n8n webhook node, a Make scenario,
 * or a tiny serverless function.
 *
 * Speech-to-text: Twilio <Gather input="speech"> (built-in) or Whisper
 * for higher accuracy on accents/multilingual calls.
 * Text-to-speech: Twilio <Say> (Polly voices) or ElevenLabs/OpenAI TTS
 * via <Play> for premium voices.
 *
 * Environment: AGENT_CHAT_URL, CLIENT_ID, VOICE_LANGUAGE (default en-US),
 * VOICE_NAME (default Polly.Joanna), MAX_TURNS (default 12).
 */
'use strict';

function escapeXml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** Strip markdown/citations so TTS sounds natural. */
function speakable(text) {
  return String(text || '')
    .replace(/\[\d+\]/g, '')                 // citation markers
    .replace(/\*\*([^*]+)\*\*/g, '$1')       // bold
    .replace(/\*([^*]+)\*/g, '$1')           // italic
    .replace(/`([^`]+)`/g, '$1')             // code
    .replace(/https?:\/\/\S+/g, 'the link I will text you')
    .replace(/\s+/g, ' ')
    .trim();
}

function say(text, cfg) {
  return `<Say voice="${escapeXml(cfg.voice)}" language="${escapeXml(cfg.language)}">${escapeXml(speakable(text))}</Say>`;
}

function gather(cfg, actionPath, promptText) {
  return `<Gather input="speech" action="${escapeXml(actionPath)}" method="POST" ` +
    `speechTimeout="auto" language="${escapeXml(cfg.language)}" ` +
    `hints="order, refund, return, shipping, tracking, human, agent">${say(promptText, cfg)}</Gather>`;
}

/** TwiML for the initial call answer. */
function buildGreetingTwiml(cfg) {
  const greeting = cfg.greeting || `Thanks for calling ${cfg.companyName || 'us'}. How can I help you today?`;
  return `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    gather(cfg, '/voice/turn?turn=1', greeting) +
    say('Sorry, I did not hear anything. Please call back when you are ready. Goodbye.', cfg) +
    `<Hangup/></Response>`;
}

/**
 * TwiML for a conversation turn.
 * agentResponse: Workflow B /chat payload {reply, decision, conversation_id}
 * turn: current turn number (1-based)
 */
function buildTurnTwiml(cfg, agentResponse, turn) {
  const reply = (agentResponse && agentResponse.reply) || 'Sorry, something went wrong. Let me connect you with a teammate.';
  const decision = (agentResponse && agentResponse.decision) || 'fallback';
  const parts = ['<?xml version="1.0" encoding="UTF-8"?><Response>'];

  if (decision === 'escalated') {
    parts.push(say(reply, cfg));
    if (cfg.transferNumber) {
      parts.push(say('Connecting you now. Please hold.', cfg));
      parts.push(`<Dial timeout="30">${escapeXml(cfg.transferNumber)}</Dial>`);
      parts.push(say('Our team is unavailable right now. We have created a ticket and will call you back. Goodbye.', cfg));
    } else {
      parts.push(say('We have created a ticket and a teammate will call you back shortly. Goodbye.', cfg));
    }
    parts.push('<Hangup/></Response>');
    return parts.join('');
  }

  parts.push(say(reply, cfg));
  if (turn >= (cfg.maxTurns || 12)) {
    parts.push(say('Thanks for calling. If you need anything else, our team is happy to help. Goodbye.', cfg));
    parts.push('<Hangup/></Response>');
    return parts.join('');
  }
  parts.push(gather(cfg, `/voice/turn?turn=${turn + 1}`, 'Anything else I can help with?'));
  parts.push(say('Thanks for calling. Goodbye.', cfg));
  parts.push('<Hangup/></Response>');
  return parts.join('');
}

/** Normalize a Twilio webhook body into an agent /chat payload. */
function buildChatPayload(cfg, twilioBody) {
  const speech = (twilioBody.SpeechResult || '').trim();
  const confidence = parseFloat(twilioBody.Confidence || '0');
  return {
    client_id: cfg.clientId,
    session_id: `voice:${twilioBody.CallSid || 'unknown'}`,
    message: speech,
    language: (cfg.language || 'en-US').slice(0, 2),
    channel: 'voice',
    metadata: {
      call_sid: twilioBody.CallSid || null,
      from: twilioBody.From || null,
      stt_confidence: Number.isFinite(confidence) ? confidence : null,
      low_confidence: Number.isFinite(confidence) && confidence < 0.5
    }
  };
}

/** Low-confidence STT should ask for a repeat instead of guessing. */
function buildRepeatTwiml(cfg, turn) {
  return `<?xml version="1.0" encoding="UTF-8"?><Response>` +
    gather(cfg, `/voice/turn?turn=${turn}`, 'Sorry, I did not catch that. Could you say it again?') +
    say('Thanks for calling. Goodbye.', cfg) +
    `<Hangup/></Response>`;
}

function defaultConfig(env) {
  env = env || {};
  return {
    clientId: env.CLIENT_ID || '',
    companyName: env.COMPANY_NAME || 'Demo Store',
    language: env.VOICE_LANGUAGE || 'en-US',
    voice: env.VOICE_NAME || 'Polly.Joanna',
    transferNumber: env.VOICE_TRANSFER_NUMBER || '',
    maxTurns: parseInt(env.MAX_TURNS || '12', 10),
    greeting: env.VOICE_GREETING || ''
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { escapeXml, speakable, buildGreetingTwiml, buildTurnTwiml, buildChatPayload, buildRepeatTwiml, defaultConfig };
}

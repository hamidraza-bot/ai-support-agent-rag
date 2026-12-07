/* ============================================================================
   AI Customer Support Agent (RAG) — embeddable chat widget
   Vanilla JS, zero dependencies. Talks to n8n Workflow B:
     POST {apiBaseUrl}/webhook/chat           -> { conversation_id, reply,
        citations: [{n, title, url}], language, decision, message_id,
        actions: { feedback, talk_to_human } }
     POST {apiBaseUrl}/webhook/chat/feedback  -> { ok: true }
   Configure via window.SupportAgentConfig before loading this script.
   ============================================================================ */
(function (global) {
  'use strict';

  /* ---------------- Pure helpers (unit-tested) ---------------- */
  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  // Minimal, XSS-safe markdown: bold, italic, inline code, links, lists,
  // paragraphs. Input is escaped first; only our own tags are introduced.
  function renderMarkdown(text) {
    var html = escapeHtml(text);
    html = html.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
    html = html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    html = html.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<em>$2</em>');
    html = html.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    var lines = html.split('\n');
    var out = [], inList = false;
    lines.forEach(function (line) {
      var m = line.match(/^\s*[-•]\s+(.*)$/);
      if (m) {
        if (!inList) { out.push('<ul>'); inList = true; }
        out.push('<li>' + m[1] + '</li>');
      } else {
        if (inList) { out.push('</ul>'); inList = false; }
        if (line.trim()) out.push('<p>' + line + '</p>');
      }
    });
    if (inList) out.push('</ul>');
    return out.join('');
  }

  // Turn [n] citation markers into superscript anchors to the sources list.
  function linkifyCitations(html, citations) {
    if (!citations || !citations.length) return html;
    var known = {};
    citations.forEach(function (c) { known[c.n] = c; });
    return html.replace(/\[(\d+)\]/g, function (m, n) {
      if (!known[n]) return m;
      return '<sup class="sa-cite"><a href="#sa-src-' + n + '" data-cite="' + n + '">[' + n + ']</a></sup>';
    });
  }

  function buildChatPayload(cfg, state, message) {
    return {
      client_id: cfg.clientId,
      session_id: state.sessionId,
      conversation_id: state.conversationId || undefined,
      customer_id: state.sessionId,
      name: state.name || undefined,
      email: state.email || undefined,
      language: cfg.locale || undefined,
      message: message,
      page_url: typeof location !== 'undefined' ? location.href : undefined
    };
  }

  function buildThumbsPayload(cfg, state, messageId, value) {
    return {
      client_id: cfg.clientId,
      conversation_id: state.conversationId,
      message_id: messageId || null,
      rating_type: 'thumbs',
      thumbs_value: value
    };
  }

  function buildCsatPayload(cfg, state, value, comment) {
    return {
      client_id: cfg.clientId,
      conversation_id: state.conversationId,
      rating_type: 'csat',
      csat_value: value,
      comment: comment || null
    };
  }

  function backoffDelay(attempt) {
    return Math.min(8000, 500 * Math.pow(2, attempt));
  }

  function uid() {
    return 'web-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  var helpers = {
    escapeHtml: escapeHtml,
    renderMarkdown: renderMarkdown,
    linkifyCitations: linkifyCitations,
    buildChatPayload: buildChatPayload,
    buildThumbsPayload: buildThumbsPayload,
    buildCsatPayload: buildCsatPayload,
    backoffDelay: backoffDelay,
    uid: uid
  };
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = helpers;
  }
  if (typeof document === 'undefined') return;

  /* ---------------- Configuration ---------------- */
  var DEFAULTS = {
    apiBaseUrl: '',
    clientId: '',
    apiKey: '',
    companyName: 'Support',
    primaryColor: '#0f766e',
    position: 'bottom-right',
    greeting: 'Hi! Ask us anything — we reply in seconds.',
    launcherLabel: 'Chat with us',
    suggestedQuestions: [],
    showSources: true,
    csatEnabled: true,
    collectEmail: false,
    privacyUrl: '',
    locale: '',
    mock: false
  };
  var cfg = Object.assign({}, DEFAULTS, global.SupportAgentConfig || {});

  var STRINGS = {
    placeholder: 'Type your message…',
    send: 'Send',
    close: 'Close chat',
    endChat: 'End chat',
    talkHuman: 'Talk to a human',
    sources: 'Sources',
    helpful: 'Was this helpful?',
    csatAsk: 'How did we do? Tap a star to rate this conversation.',
    csatThanks: 'Thank you! Glad we could help.',
    csatLow: 'Sorry we missed the mark. What could we have done better? (optional)',
    submit: 'Submit',
    escalated: 'A human teammate has been notified and will follow up here by email.',
    error: 'Something went wrong sending that. Please try again.',
    retry: 'Retry',
    typing: 'Assistant is typing',
    emailPrompt: 'Your email (so we can follow up if needed)',
    namePrompt: 'Your name (optional)',
    startChat: 'Start chat',
    poweredBy: 'AI assistant · answers from our help center'
  };

  /* ---------------- State ---------------- */
  var STORE_KEY = 'sa-widget-' + (cfg.clientId || 'default');
  var state = { sessionId: uid(), conversationId: null, name: '', email: '', history: [], csatShown: false };
  try {
    var saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved && saved.sessionId) state = Object.assign(state, saved);
  } catch (e) { /* storage unavailable: session-only */ }
  function persist() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  /* ---------------- DOM ---------------- */
  var root = document.createElement('div');
  root.className = 'sa-widget sa-' + cfg.position;
  root.style.setProperty('--sa-primary', cfg.primaryColor);
  root.innerHTML =
    '<button class="sa-launcher" aria-haspopup="dialog" aria-expanded="false">' +
      '<span class="sa-launcher-icon" aria-hidden="true">' +
        '<svg width="22" height="22" viewBox="0 0 24 24" fill="none"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
      '</span><span class="sa-launcher-label"></span><span class="sa-dot" hidden></span>' +
    '</button>' +
    '<section class="sa-panel" role="dialog" aria-modal="false" aria-label="Customer support chat" hidden>' +
      '<header class="sa-header">' +
        '<div class="sa-header-main"><div class="sa-title"></div><div class="sa-subtitle"><span class="sa-status"></span><span class="sa-powered"></span></div></div>' +
        '<button class="sa-icon-btn sa-end" type="button"></button>' +
        '<button class="sa-icon-btn sa-close" type="button" aria-label="' + STRINGS.close + '">✕</button>' +
      '</header>' +
      '<div class="sa-banner" hidden></div>' +
      '<div class="sa-messages" role="log" aria-live="polite"></div>' +
      '<div class="sa-prechat" hidden>' +
        '<input class="sa-prechat-name" type="text" autocomplete="name">' +
        '<input class="sa-prechat-email" type="email" autocomplete="email">' +
        '<button class="sa-prechat-start" type="button"></button>' +
      '</div>' +
      '<form class="sa-composer">' +
        '<textarea class="sa-input" rows="1" maxlength="2000" aria-label="Message"></textarea>' +
        '<button class="sa-send" type="submit" aria-label="' + STRINGS.send + '">' +
          '<svg width="18" height="18" viewBox="0 0 24 24" fill="none"><path d="M22 2 11 13M22 2l-7 20-4-9-9-4 20-7z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
        '</button>' +
      '</form>' +
      '<footer class="sa-footer"></footer>' +
    '</section>';
  document.body.appendChild(root);

  var $ = function (sel) { return root.querySelector(sel); };
  var launcher = $('.sa-launcher'), panel = $('.sa-panel'), messagesEl = $('.sa-messages'),
      input = $('.sa-input'), banner = $('.sa-banner'), prechat = $('.sa-prechat');

  $('.sa-launcher-label').textContent = cfg.launcherLabel;
  $('.sa-title').textContent = cfg.companyName;
  $('.sa-powered').textContent = STRINGS.poweredBy;
  $('.sa-end').textContent = STRINGS.endChat;
  input.placeholder = STRINGS.placeholder;
  $('.sa-prechat-name').placeholder = STRINGS.namePrompt;
  $('.sa-prechat-email').placeholder = STRINGS.emailPrompt;
  $('.sa-prechat-start').textContent = STRINGS.startChat;
  var footer = $('.sa-footer');
  if (cfg.privacyUrl) {
    var a = document.createElement('a');
    a.href = cfg.privacyUrl; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.textContent = 'Privacy';
    footer.appendChild(a);
  }

  var isOpen = false, sending = false, greeted = false;

  function scrollDown() { messagesEl.scrollTop = messagesEl.scrollHeight; }

  function addMessage(role, html, opts) {
    opts = opts || {};
    var wrap = document.createElement('div');
    wrap.className = 'sa-msg sa-' + role;
    var bubble = document.createElement('div');
    bubble.className = 'sa-bubble';
    bubble.setAttribute('dir', 'auto');
    bubble.innerHTML = html;
    wrap.appendChild(bubble);
    if (opts.citations && opts.citations.length && cfg.showSources) {
      var src = document.createElement('div');
      src.className = 'sa-sources';
      src.innerHTML = '<div class="sa-sources-title">' + STRINGS.sources + '</div>';
      opts.citations.forEach(function (c) {
        var item = document.createElement('div');
        item.className = 'sa-source'; item.id = 'sa-src-' + c.n;
        var label = '[' + c.n + '] ' + escapeHtml(c.title || 'Source');
        item.innerHTML = c.url
          ? '<a href="' + escapeHtml(c.url) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>'
          : label;
        src.appendChild(item);
      });
      wrap.appendChild(src);
    }
    if (role === 'assistant' && opts.messageId) {
      var fb = document.createElement('div');
      fb.className = 'sa-feedback';
      fb.innerHTML = '<span>' + STRINGS.helpful + '</span>' +
        '<button type="button" data-v="up" aria-label="Helpful">👍</button>' +
        '<button type="button" data-v="down" aria-label="Not helpful">👎</button>';
      fb.addEventListener('click', function (ev) {
        var btn = ev.target.closest('button'); if (!btn) return;
        sendFeedback(buildThumbsPayload(cfg, state, opts.messageId, btn.dataset.v));
        fb.querySelectorAll('button').forEach(function (b) { b.disabled = true; });
        btn.classList.add('sa-chosen');
      });
      wrap.appendChild(fb);
    }
    messagesEl.appendChild(wrap);
    scrollDown();
    return wrap;
  }

  function addTyping() {
    var t = document.createElement('div');
    t.className = 'sa-msg sa-assistant sa-typing-wrap';
    t.innerHTML = '<div class="sa-bubble sa-typing" aria-label="' + STRINGS.typing + '"><span></span><span></span><span></span></div>';
    messagesEl.appendChild(t); scrollDown();
    return t;
  }

  function addChips(questions) {
    if (!questions || !questions.length) return;
    var wrap = document.createElement('div');
    wrap.className = 'sa-chips';
    questions.forEach(function (q) {
      var chip = document.createElement('button');
      chip.type = 'button'; chip.className = 'sa-chip'; chip.textContent = q;
      chip.addEventListener('click', function () { wrap.remove(); send(q); });
      wrap.appendChild(chip);
    });
    messagesEl.appendChild(wrap); scrollDown();
  }

  function greet() {
    if (greeted) return; greeted = true;
    if (state.history.length) {
      state.history.forEach(function (h) {
        addMessage(h.role, h.role === 'user' ? '<p>' + escapeHtml(h.text) + '</p>' : linkifyCitations(renderMarkdown(h.text), h.citations), { citations: h.citations, messageId: h.messageId });
      });
      return;
    }
    addMessage('assistant', '<p>' + escapeHtml(cfg.greeting) + '</p>');
    addChips(cfg.suggestedQuestions);
  }

  function showCsat() {
    if (!cfg.csatEnabled || state.csatShown || !state.conversationId) return;
    state.csatShown = true; persist();
    var wrap = document.createElement('div');
    wrap.className = 'sa-msg sa-assistant';
    var box = document.createElement('div');
    box.className = 'sa-bubble sa-csat';
    box.innerHTML = '<p>' + STRINGS.csatAsk + '</p><div class="sa-stars" role="radiogroup" aria-label="Rating">' +
      [1, 2, 3, 4, 5].map(function (n) { return '<button type="button" data-v="' + n + '" aria-label="' + n + ' stars">★</button>'; }).join('') +
      '</div><div class="sa-csat-extra" hidden><textarea rows="2"></textarea><button type="button" class="sa-csat-submit">' + STRINGS.submit + '</button></div>';
    wrap.appendChild(box); messagesEl.appendChild(wrap); scrollDown();
    var chosen = 0;
    box.querySelector('.sa-stars').addEventListener('click', function (ev) {
      var btn = ev.target.closest('button'); if (!btn) return;
      chosen = Number(btn.dataset.v);
      box.querySelectorAll('.sa-stars button').forEach(function (b) { b.classList.toggle('sa-on', Number(b.dataset.v) <= chosen); });
      if (chosen >= 4) {
        sendFeedback(buildCsatPayload(cfg, state, chosen, ''));
        box.innerHTML = '<p>' + STRINGS.csatThanks + '</p>';
      } else {
        var extra = box.querySelector('.sa-csat-extra');
        extra.hidden = false;
        extra.querySelector('textarea').placeholder = STRINGS.csatLow;
      }
    });
    box.querySelector('.sa-csat-submit').addEventListener('click', function () {
      sendFeedback(buildCsatPayload(cfg, state, chosen, box.querySelector('textarea').value));
      box.innerHTML = '<p>' + STRINGS.csatThanks + '</p>';
    });
  }

  /* ---------------- Network ---------------- */
  function apiFetch(path, payload, attempt) {
    attempt = attempt || 0;
    if (cfg.mock) return mockFetch(path, payload);
    return fetch(cfg.apiBaseUrl.replace(/\/$/, '') + path, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, cfg.apiKey ? { 'x-api-key': cfg.apiKey } : {}),
      body: JSON.stringify(payload)
    }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).catch(function (err) {
      if (attempt < 2) {
        return new Promise(function (resolve) { setTimeout(resolve, backoffDelay(attempt)); })
          .then(function () { return apiFetch(path, payload, attempt + 1); });
      }
      throw err;
    });
  }

  function sendFeedback(payload) {
    apiFetch('/webhook/chat/feedback', payload).catch(function () { /* feedback is best-effort */ });
  }

  function send(text) {
    var message = (text != null ? text : input.value).trim();
    if (!message || sending) return;
    input.value = ''; autoGrow();
    sending = true;
    addMessage('user', '<p>' + escapeHtml(message) + '</p>');
    state.history.push({ role: 'user', text: message }); persist();
    var typing = addTyping();
    apiFetch('/webhook/chat', buildChatPayload(cfg, state, message))
      .then(function (data) {
        typing.remove();
        if (data.conversation_id) state.conversationId = data.conversation_id;
        var citations = data.citations || [];
        addMessage('assistant', linkifyCitations(renderMarkdown(data.reply || ''), citations),
          { citations: citations, messageId: data.message_id });
        state.history.push({ role: 'assistant', text: data.reply || '', citations: citations, messageId: data.message_id });
        state.history = state.history.slice(-40); persist();
        if (data.decision === 'escalated') {
          banner.hidden = false;
          banner.textContent = STRINGS.escalated;
          setTimeout(showCsat, 1200);
        }
        if (data.actions && data.actions.talk_to_human) addHumanChip();
      })
      .catch(function () {
        typing.remove();
        var errWrap = addMessage('assistant', '<p>' + STRINGS.error + '</p>');
        var retry = document.createElement('button');
        retry.type = 'button'; retry.className = 'sa-retry'; retry.textContent = STRINGS.retry;
        retry.addEventListener('click', function () { errWrap.remove(); send(message); });
        errWrap.querySelector('.sa-bubble').appendChild(retry);
      })
      .finally(function () { sending = false; });
  }

  var humanChipShown = false;
  function addHumanChip() {
    if (humanChipShown) return; humanChipShown = true;
    addChips([STRINGS.talkHuman]);
  }

  /* ---------------- Mock responder (demo only) ---------------- */
  function mockFetch(path, payload) {
    return new Promise(function (resolve) {
      setTimeout(function () {
        if (path.indexOf('feedback') !== -1) return resolve({ ok: true });
        var msg = String(payload.message || '').toLowerCase();
        var base = { conversation_id: state.conversationId || 'demo-conv-1', language: 'en', message_id: 'demo-msg-' + Date.now() };
        if (/human|agent|person/.test(msg)) {
          return resolve(Object.assign(base, {
            decision: 'escalated', citations: [],
            reply: "I've connected you with a human teammate — your ticket reference is **SUP-DEMO42**. We typically reply within 2 business hours.",
            actions: { feedback: true, talk_to_human: false }
          }));
        }
        if (/order|track|delivery|where/.test(msg)) {
          var hasOrder = /#?\d{4,}/.test(msg), hasEmail = /@/.test(msg);
          if (!hasOrder || !hasEmail) {
            return resolve(Object.assign(base, {
              decision: 'answered', citations: [],
              reply: "I can check that for you. Could you share your **order number** and the **email used at checkout**? (Try: order 1042, demo@example.com)",
              actions: { feedback: true, talk_to_human: true }
            }));
          }
          return resolve(Object.assign(base, {
            decision: 'answered',
            citations: [{ n: 1, title: 'Shipping & Delivery Policy', url: 'https://example.com/shipping' }],
            reply: "Good news — order **1042** has shipped and is out for delivery today. Standard delivery takes 3–5 business days [1]. Tracking updates are emailed as the parcel moves.",
            actions: { feedback: true, talk_to_human: true }
          }));
        }
        if (/return|refund|exchange/.test(msg)) {
          return resolve(Object.assign(base, {
            decision: 'answered',
            citations: [{ n: 1, title: 'Returns & Refunds', url: 'https://example.com/returns' }],
            reply: "You can return items within **30 days** of delivery [1]. Once we receive your return, refunds land on your original payment method within 5–7 business days [1].\n\nWant me to check a specific order's eligibility?",
            actions: { feedback: true, talk_to_human: true }
          }));
        }
        resolve(Object.assign(base, {
          decision: 'answered',
          citations: [{ n: 1, title: 'Help Center', url: 'https://example.com/help' }],
          reply: "Happy to help! In this demo I can answer questions about **orders**, **shipping**, **returns** and **refunds** [1]. Try one of the suggestions, or ask for a human.",
          actions: { feedback: true, talk_to_human: true }
        }));
      }, 700);
    });
  }

  /* ---------------- Events ---------------- */
  function autoGrow() {
    input.style.height = 'auto';
    input.style.height = Math.min(120, input.scrollHeight) + 'px';
  }
  input.addEventListener('input', autoGrow);
  input.addEventListener('keydown', function (ev) {
    if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); send(); }
  });
  $('.sa-composer').addEventListener('submit', function (ev) { ev.preventDefault(); send(); });

  function setOpen(open) {
    isOpen = open;
    panel.hidden = !open;
    launcher.setAttribute('aria-expanded', String(open));
    root.classList.toggle('sa-open', open);
    if (open) {
      $('.sa-dot').hidden = true;
      if (cfg.collectEmail && !state.email && !state.history.length) {
        prechat.hidden = false;
        $('.sa-composer').hidden = true;
      } else {
        prechat.hidden = true;
        $('.sa-composer').hidden = false;
        greet();
        input.focus();
      }
    }
  }
  launcher.addEventListener('click', function () { setOpen(!isOpen); });
  $('.sa-close').addEventListener('click', function () { setOpen(false); launcher.focus(); });
  $('.sa-end').addEventListener('click', function () { showCsat(); });
  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape' && isOpen) { setOpen(false); launcher.focus(); }
  });
  $('.sa-prechat-start').addEventListener('click', function () {
    state.name = $('.sa-prechat-name').value.trim();
    state.email = $('.sa-prechat-email').value.trim();
    persist();
    prechat.hidden = true;
    $('.sa-composer').hidden = false;
    greet(); input.focus();
  });

  global.SupportAgent = { open: function () { setOpen(true); }, close: function () { setOpen(false); }, send: send, helpers: helpers };
})(typeof window !== 'undefined' ? window : this);

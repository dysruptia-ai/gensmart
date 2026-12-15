/* GenSmart Web Widget Loader v1.0 */
(function () {
  'use strict';

  var scriptTag = document.currentScript;
  if (!scriptTag) return;

  var agentId = scriptTag.getAttribute('data-agent-id');
  if (!agentId) {
    console.error('[GenSmart] Missing data-agent-id attribute on widget script tag');
    return;
  }

  // Derive base URL from script src (e.g. https://www.gensmart.co/widget.js -> https://www.gensmart.co)
  var scriptSrc = scriptTag.src || '';
  var baseUrl = scriptSrc.replace(/\/widget\.js(\?.*)?$/, '') || window.location.origin;

  // API base: prefer data-api-url attribute, otherwise derive from baseUrl
  // e.g. https://www.gensmart.co -> https://api.gensmart.co
  var apiBase = scriptTag.getAttribute('data-api-url');
  if (!apiBase) {
    try {
      var urlObj = new URL(baseUrl);
      // Strip www. prefix before adding api. prefix
      if (urlObj.hostname.startsWith('www.')) {
        urlObj.hostname = urlObj.hostname.substring(4);
      }
      if (!urlObj.hostname.startsWith('api.')) {
        urlObj.hostname = 'api.' + urlObj.hostname;
      }
      apiBase = urlObj.origin;
    } catch (e) {
      apiBase = baseUrl;
    }
  }

  var isOpen = false;
  // web-71: the chat page posted gensmart:ready (its own close button works). Until then the bubble
  // with the X stays visible on phones, so nobody gets trapped in a full-screen chat.
  var chatReady = false;
  var isSpanish = /^es\b/i.test(navigator.language || '');
  var LABEL_OPEN = isSpanish ? 'Abrir chat' : 'Open chat';
  var LABEL_CLOSE = isSpanish ? 'Cerrar chat' : 'Close chat';
  var bubbleEl = null;
  var bubbleTextEl = null;
  var containerEl = null;

  function fetchConfig(cb) {
    var url = apiBase + '/api/widget/' + agentId + '/config';
    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      if (xhr.status === 200) {
        try {
          cb(null, JSON.parse(xhr.responseText));
        } catch (e) {
          cb(e, null);
        }
      } else {
        cb(new Error('HTTP ' + xhr.status), null);
      }
    };
    xhr.send();
  }

  // web-62: colors computed by the API with packages/shared widgetBrandColors (the same function the
  // chat page uses): icon on the brand color, and the bubble text on white (brand color or dark).
  function createStyles(primaryColor, position, bubbleTextColor) {
    var isRight = position !== 'bottom-left';
    var side = isRight ? 'right' : 'left';
    var textSide = isRight ? 'right:96px' : 'left:96px';
    var style = document.createElement('style');
    style.textContent =
      '#gensmart-bubble{position:fixed;bottom:24px;' + side + ':24px;width:60px;height:60px;border-radius:50%;background:' + primaryColor + ';cursor:pointer;z-index:999999;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 20px rgba(0,0,0,.2);transition:transform .2s,box-shadow .2s,opacity .4s;opacity:0;transform:scale(0);}' +
      '#gensmart-bubble:hover{transform:scale(1.08)!important;box-shadow:0 6px 28px rgba(0,0,0,.28);}' +
      '#gensmart-bubble-text{position:fixed;bottom:32px;' + textSide + ';background:#fff;color:' + bubbleTextColor + ';border-radius:20px;padding:8px 16px;font-size:14px;font-weight:500;font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;box-shadow:0 2px 12px rgba(0,0,0,.12);z-index:999999;opacity:0;transition:opacity .4s;pointer-events:none;}' +
      '#gensmart-container{position:fixed;bottom:100px;' + side + ':24px;width:380px;height:520px;border-radius:16px;overflow:hidden;box-shadow:0 8px 40px rgba(0,0,0,.15);z-index:999998;display:none;opacity:0;transform:translateY(20px);transition:opacity .25s,transform .25s;}' +
      '#gensmart-container iframe{width:100%;height:100%;border:0;display:block;}' +
      '@media(prefers-reduced-motion:reduce){#gensmart-bubble,#gensmart-bubble-text,#gensmart-container{transition:none!important;}#gensmart-bubble:hover{transform:none!important;}}' +
      '@media(max-width:767px){#gensmart-container{bottom:0;' + side + ':0;width:100vw;width:100dvw;height:100vh;height:100dvh;border-radius:0;}#gensmart-bubble-text{display:none!important;}' +
      // web-71: the full-screen chat has its own X; the bubble would cover the send button
      '#gensmart-bubble.gensmart-is-open.gensmart-chat-ready{display:none!important;}}';
    document.head.appendChild(style);
  }

  // Icons use currentColor: the bubble's `color` is config.on_primary (white or dark)
  var CHAT_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"></path></svg>';
  var CLOSE_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';
  var iframeEl = null;

  // web-71: state classes (CSS decides, so rotating the phone or widening the window brings the bubble back)
  function syncBubble() {
    var cls = '';
    if (isOpen) cls += ' gensmart-is-open';
    if (chatReady) cls += ' gensmart-chat-ready';
    bubbleEl.className = cls.replace(/^ /, '');
    bubbleEl.setAttribute('aria-label', isOpen ? LABEL_CLOSE : LABEL_OPEN);
    bubbleEl.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }

  function openChat() {
    if (isOpen) return;
    isOpen = true;
    // web-90: lets the host page measure openings (only person-made: openChat is only called from the
    // bubble's click/keyboard handlers). Harmless when nobody listens.
    try {
      window.dispatchEvent(new CustomEvent('gensmart:widget-open'));
    } catch (e) { /* old browsers: the chat still opens */ }
    containerEl.style.display = 'block';
    bubbleEl.innerHTML = CLOSE_ICON;
    syncBubble();
    if (bubbleTextEl) bubbleTextEl.style.display = 'none';
    requestAnimationFrame(function () {
      containerEl.style.opacity = '1';
      containerEl.style.transform = 'translateY(0)';
      // web-62: the chat focuses its input when it opens
      try {
        iframeEl.focus();
        iframeEl.contentWindow.postMessage({ type: 'gensmart:open' }, baseUrl);
      } catch (e) { /* the chat still works */ }
    });
  }

  function closeChat() {
    if (!isOpen) return;
    isOpen = false;
    containerEl.style.opacity = '0';
    containerEl.style.transform = 'translateY(20px)';
    bubbleEl.innerHTML = CHAT_ICON;
    syncBubble();
    if (bubbleTextEl) bubbleTextEl.style.display = '';
    // web-71: focus goes back to the bubble (it is visible again once the chat is closed)
    try { bubbleEl.focus(); } catch (e) { /* nothing to do */ }
    setTimeout(function () {
      if (!isOpen) containerEl.style.display = 'none';
    }, 250);
  }

  function init(config) {
    var primaryColor = config.primary_color || '#25D366';
    var position = config.position || 'bottom-right';
    var iframeUrl = baseUrl + '/widget/' + agentId;
    var onPrimary = config.on_primary || '#ffffff';
    var bubbleTextColor = config.bubble_text_color || primaryColor;

    createStyles(primaryColor, position, bubbleTextColor);

    // Create bubble
    bubbleEl = document.createElement('div');
    bubbleEl.id = 'gensmart-bubble';
    bubbleEl.setAttribute('role', 'button');
    bubbleEl.setAttribute('aria-label', LABEL_OPEN);
    bubbleEl.setAttribute('aria-expanded', 'false');
    bubbleEl.setAttribute('tabindex', '0');
    bubbleEl.innerHTML = CHAT_ICON;
    bubbleEl.style.color = onPrimary;
    bubbleEl.addEventListener('click', function () { isOpen ? closeChat() : openChat(); });
    bubbleEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { isOpen ? closeChat() : openChat(); }
    });

    // Create iframe container
    containerEl = document.createElement('div');
    containerEl.id = 'gensmart-container';

    var iframe = document.createElement('iframe');
    iframeEl = iframe;
    iframe.src = iframeUrl;
    iframe.setAttribute('title', config.name + ' Chat');
    iframe.setAttribute('allow', 'microphone');
    containerEl.appendChild(iframe);

    // Listen for postMessages from iframe
    window.addEventListener('message', function (event) {
      if (event.source !== iframe.contentWindow) return;
      var data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'gensmart:close') closeChat();
      // web-71: may arrive before the chat is opened; it only matters while open on phones
      if (data.type === 'gensmart:ready') {
        chatReady = true;
        syncBubble();
      }
    });

    // Create bubble text pill (if configured)
    var bubbleText = config.bubble_text || '';
    if (bubbleText) {
      bubbleTextEl = document.createElement('span');
      bubbleTextEl.id = 'gensmart-bubble-text';
      bubbleTextEl.textContent = bubbleText;
    }

    document.body.appendChild(bubbleEl);
    if (bubbleTextEl) document.body.appendChild(bubbleTextEl);
    document.body.appendChild(containerEl);

    // Animate bubble in after short delay
    setTimeout(function () {
      bubbleEl.style.opacity = '1';
      bubbleEl.style.transform = 'scale(1)';
      if (bubbleTextEl) bubbleTextEl.style.opacity = '1';
    }, 600);
  }

  function start() {
    fetchConfig(function (err, config) {
      if (err || !config) {
        console.warn('[GenSmart] Could not load widget config:', err);
        return;
      }
      init(config);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();

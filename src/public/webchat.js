(function () {
  "use strict";
  var scripts = Array.prototype.slice.call(document.querySelectorAll("script[data-key]"));
  scripts.forEach(function (script) {
    var key = script.getAttribute("data-key") || "";
    if (!/^aw_live_[A-Za-z0-9_-]{35,80}$/.test(key)) return;
    if (script.dataset.awMounted === "true") return;
    script.dataset.awMounted = "true";

    var apiBase;
    try { apiBase = new URL(script.src, window.location.href).origin; } catch (_) { return; }
    var storageKey = "aw_live_chat_" + key.slice(0, 16);
    var host = document.createElement("div");
    host.setAttribute("data-ai-workforce-chat", "");
    var mountTarget = script.dataset.target ? document.querySelector(script.dataset.target) : null;
    (mountTarget || document.body || document.documentElement).appendChild(host);
    var root = host.attachShadow ? host.attachShadow({ mode: "open" }) : host;
    var style = document.createElement("style");
    style.textContent = `
      :host{all:initial;display:block;font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;color:#20312d}
      *{box-sizing:border-box}
      .launcher{position:fixed;z-index:2147483000;bottom:22px;right:22px;border:0;border-radius:999px;padding:0 19px;height:56px;background:#244c3c;color:#fff;box-shadow:0 8px 28px #10291f38;font-family:inherit;font-size:14px;font-weight:600;cursor:pointer;display:flex;align-items:center;gap:10px}
      .launcher.left{right:auto;left:22px}
      .launcher-mark{display:grid;place-items:center;width:27px;height:27px;border-radius:50%;background:#ffffff22;font-size:16px}
      .panel{position:fixed;z-index:2147483000;right:22px;bottom:90px;width:min(370px,calc(100vw - 28px));height:min(560px,calc(100vh - 120px));background:#fff;border:1px solid #e5ebe7;border-radius:18px;box-shadow:0 18px 60px #14281f30;display:none;overflow:hidden}
      .panel.left{right:auto;left:22px}
      .panel.open{display:flex;flex-direction:column}
      .panel.full{position:relative;inset:auto;width:min(100%,820px);height:min(760px,calc(100vh - 48px));margin:24px auto;border-radius:18px;display:flex;box-shadow:0 16px 50px #14281f20}
      .panel.full .messages{min-height:0}
      @media(max-width:600px){.panel.full{width:100%;height:100dvh;max-height:100dvh;margin:0;border:0;border-radius:0}}
      .head{display:flex;align-items:center;gap:11px;padding:16px 17px;background:var(--accent,#315b4c);color:white}
      .avatar{width:37px;height:37px;border-radius:50%;display:grid;place-items:center;background:#ffffff25;font-size:18px}
      .head-copy{flex:1;min-width:0}.head-copy strong{display:block;font-size:14px;font-weight:650}.head-copy span{display:block;margin-top:3px;font-size:11px;opacity:.8}
      .close{border:0;background:#ffffff20;color:white;width:30px;height:30px;border-radius:50%;font-size:19px;cursor:pointer}
      .messages{flex:1;overflow:auto;padding:16px 13px;background:#f7f9f7;display:flex;flex-direction:column;gap:10px}
      .welcome{align-self:flex-start;max-width:88%;padding:11px 13px;background:white;border:1px solid #e8eeea;border-radius:4px 13px 13px 13px;font-size:13px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
      .bubble{align-self:flex-start;max-width:88%;padding:10px 12px;background:white;border:1px solid #e8eeea;border-radius:4px 13px 13px 13px;font-size:13px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere}
      .bubble.mine{align-self:flex-end;background:var(--accent,#315b4c);border-color:var(--accent,#315b4c);color:white;border-radius:13px 4px 13px 13px}
      .bubble.system{align-self:center;background:#eef2ef;color:#617168;border:0;font-size:11px;text-align:center}
      .composer{display:flex;gap:8px;padding:12px;border-top:1px solid #edf0ed;background:#fff}
      .composer textarea{flex:1;min-width:0;max-height:92px;resize:none;border:1px solid #e1e8e3;border-radius:11px;padding:10px 11px;outline:none;font-family:inherit;font-size:13px;color:#253630}
      .composer textarea:focus{border-color:var(--accent,#315b4c)}
      .send{width:42px;height:42px;align-self:flex-end;border:0;border-radius:11px;background:var(--accent,#315b4c);color:#fff;font-size:17px;cursor:pointer}
      .send:disabled{opacity:.45;cursor:wait}
      .foot{padding:0 12px 9px;background:white;text-align:center;color:#a0aaa4;font-size:9px}
      .error{padding:8px 12px;background:#fff5ed;color:#99623c;font-size:11px;display:none}
      .handoff-banner{display:none;padding:9px 13px;background:#edf5ef;color:#426c4e;font-size:11px;line-height:1.5}
      @media(max-width:480px){.panel,.panel.left{left:10px;right:10px;bottom:82px;width:auto;height:min(590px,calc(100vh - 100px));}.launcher{bottom:14px;right:14px}.launcher.left{left:14px}}
    `;
    root.appendChild(style);

    var launcher = document.createElement("button");
    launcher.className = "launcher";
    launcher.type = "button";
    launcher.setAttribute("aria-label", "Open chat support");
    launcher.innerHTML = '<span class="launcher-mark">✳</span><span>Chat with us</span>';
    var panel = document.createElement("section");
    panel.className = "panel";
    panel.setAttribute("aria-label", "Customer support chat");
    panel.innerHTML = '<header class="head"><div class="avatar">✳</div><div class="head-copy"><strong>Support</strong><span>Usually replies instantly</span></div><button class="close" type="button" aria-label="Close chat">×</button></header><div class="error" role="status"></div><div class="handoff-banner" role="status"></div><div class="messages" aria-live="polite"></div><form class="composer"><textarea rows="1" maxlength="4000" placeholder="Write your message…" aria-label="Your message"></textarea><button class="send" type="submit" aria-label="Send message">➤</button></form><div class="foot">Powered by AI Workforce</div>';
    root.appendChild(launcher);
    root.appendChild(panel);
    var fullPage = script.dataset.mode === "full";
    if (fullPage) { launcher.style.display = "none"; panel.classList.add("full","open"); }

    var messagesEl = panel.querySelector(".messages");
    var textarea = panel.querySelector("textarea");
    var sendButton = panel.querySelector(".send");
    var errorEl = panel.querySelector(".error");
    var handoffBanner = panel.querySelector(".handoff-banner");
    var config = null, token = "", lastSeen = null, known = Object.create(null), pendingClientMessages = Object.create(null), pollTimer = null, currentLanguage = "en";

    function showError(message) { errorEl.textContent = message; errorEl.style.display = message ? "block" : "none"; }
    function addMessage(message) {
      if (!message || !message.id || known[message.id]) return;
      if (message.created_at && (!lastSeen || new Date(message.created_at) > new Date(lastSeen))) lastSeen = message.created_at;
      if (message.client_message_id && pendingClientMessages[message.client_message_id]) {
        known[message.id] = true;
        delete pendingClientMessages[message.client_message_id];
        return;
      }
      known[message.id] = true;
      var node = document.createElement("div");
      node.className = "bubble" + (message.sender_type === "contact" ? " mine" : message.sender_type === "system" ? " system" : "");
      node.textContent = message.content || "";
      messagesEl.appendChild(node);
      messagesEl.scrollTop = messagesEl.scrollHeight;
    }
    function request(path, options) {
      return fetch(apiBase + path, Object.assign({ mode: "cors", credentials: "omit", cache: "no-store" }, options || {}));
    }
    function openPanel() {
      panel.classList.add("open");
      launcher.setAttribute("aria-expanded", "true");
      if (textarea) textarea.focus();
    }
    function closePanel() {
      panel.classList.remove("open");
      launcher.setAttribute("aria-expanded", "false");
    }
    launcher.addEventListener("click", function () { panel.classList.contains("open") ? closePanel() : openPanel(); });
    panel.querySelector(".close").addEventListener("click", closePanel);

    function authHeaders() { return { "Authorization": "Bearer " + token }; }
    async function renewSession() {
      var response = await request("/api/public/webchat/session", {
        method: "POST",
        headers: Object.assign({ "Content-Type": "application/json" }, token ? authHeaders() : {}),
        body: JSON.stringify({ key: key })
      });
      if (!response.ok) return false;
      var data = await response.json();
      token = data.session_token;
      try { window.localStorage.setItem(storageKey, token); } catch (_) {}
      return true;
    }
    async function start() {
      var cfgResponse = await request("/api/public/webchat/config?key=" + encodeURIComponent(key));
      var cfgData = await cfgResponse.json();
      if (!cfgResponse.ok) throw new Error(cfgData.error || "Chat is unavailable.");
      config = cfgData.config;
      panel.style.setProperty("--accent", config.accent_color || "#315b4c");
      launcher.style.background = config.accent_color || "#315b4c";
      var left = config.launcher_position === "left";
      launcher.classList.toggle("left", left);
      panel.classList.toggle("left", left);
      var language = config.locale === "auto" ? (navigator.language || "en").slice(0,2).toLowerCase() : config.locale;
      currentLanguage = language;
      var rtl = language === "ar";
      panel.dir = rtl ? "rtl" : "auto";
      launcher.querySelector("span:last-child").textContent = rtl ? "تحدث معنا" : language === "fr" ? "Discuter" : "Chat with us";
      panel.querySelector(".head-copy strong").textContent = config.display_name || (language === "fr" ? "Assistance" : "Support");
      panel.querySelector(".head-copy span").textContent = rtl ? "نحن هنا لمساعدتك" : language === "fr" ? "Nous sommes là pour vous aider" : "We’re here to help";
      textarea.placeholder = rtl ? "اكتب رسالتك..." : language === "fr" ? "Écrivez votre message…" : "Write your message…";
      sendButton.textContent = rtl ? "➤" : "➤";

      try { token = window.localStorage.getItem(storageKey) || ""; } catch (_) { token = ""; }
      var sessionResponse = await request("/api/public/webchat/session", {
        method: "POST", headers: Object.assign({ "Content-Type": "application/json" }, token ? authHeaders() : {}),
        body: JSON.stringify({ key: key })
      });
      if (!sessionResponse.ok && token) {
        token = "";
        try { window.localStorage.removeItem(storageKey); } catch (_) {}
        sessionResponse = await request("/api/public/webchat/session", { method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({key:key}) });
      }
      var sessionData = await sessionResponse.json();
      if (!sessionResponse.ok) throw new Error(sessionData.error || "Could not start a chat.");
      token = sessionData.session_token;
      try { window.localStorage.setItem(storageKey, token); } catch (_) {}
      var welcome = document.createElement("div");
      welcome.className = "welcome";
      welcome.textContent = sessionData.session.welcome_message || (rtl ? "مرحباً! كيف يمكننا مساعدتك؟" : "Hi! How can we help?");
      messagesEl.appendChild(welcome);
      await poll();
      var loadingNote = document.querySelector(".hosted-chat-loading");
      if (loadingNote) loadingNote.remove();
      if (fullPage) panel.classList.add("open");
      pollTimer = window.setInterval(poll, 3000);
    }
    async function poll() {
      if (!token) return;
      try {
        var suffix = lastSeen ? "?after=" + encodeURIComponent(new Date(new Date(lastSeen).getTime() - 2).toISOString()) : "";
        var response = await request("/api/public/webchat/messages" + suffix, { headers: authHeaders() });
        if (!response.ok) return;
        var data = await response.json();
        (data.messages || []).forEach(addMessage);
        var statusResponse = await request("/api/public/webchat/status", { headers: authHeaders() });
        if (statusResponse.status === 401 && await renewSession()) {
          statusResponse = await request("/api/public/webchat/status", { headers: authHeaders() });
        }
        if (statusResponse.ok) {
          var chatStatus = await statusResponse.json();
          var activeHandoff = chatStatus.handoff_active === true;
          handoffBanner.style.display = activeHandoff ? "block" : "none";
          handoffBanner.textContent = activeHandoff
            ? (currentLanguage === "ar" ? "انضم أحد أعضاء فريق الدعم لمتابعة محادثتك." : currentLanguage === "fr" ? "Un membre de notre équipe a rejoint la conversation." : "A team member has joined and will continue this conversation.")
            : "";
        }
      } catch (_) {}
    }
    panel.querySelector(".composer").addEventListener("submit", async function (event) {
      event.preventDefault();
      var content = textarea.value.trim();
      if (!content || !token) return;
      textarea.value = "";
      sendButton.disabled = true;
      showError("");
      var optimistic = document.createElement("div");
      optimistic.className = "bubble mine";
      optimistic.textContent = content;
      messagesEl.appendChild(optimistic);
      messagesEl.scrollTop = messagesEl.scrollHeight;
      var clientMessageId = crypto.randomUUID().replace(/-/g, "");
      pendingClientMessages[clientMessageId] = optimistic;
      try {
        var response = await request("/api/public/webchat/messages", {
          method: "POST",
          headers: Object.assign({ "Content-Type": "application/json" }, authHeaders()),
          body: JSON.stringify({ content: content, client_message_id: clientMessageId })
        });
        var data = await response.json();
        if (!response.ok) throw new Error(data.error || "Message could not be sent.");
        await poll();
      } catch (error) {
        delete pendingClientMessages[clientMessageId];
        optimistic.remove();
        textarea.value = content;
        showError(error && error.message ? error.message : "Please try again.");
      } finally { sendButton.disabled = false; textarea.focus(); }
    });

    start().catch(function (error) {
      var loadingNote = document.querySelector(".hosted-chat-loading");
      if (loadingNote) loadingNote.remove();
      if (!fullPage) { host.remove(); return; }
      launcher.style.display = "none";
      panel.classList.add("open");
      panel.querySelector(".head-copy strong").textContent = "Chat unavailable";
      showError(error && error.message ? error.message : "This chat is not available.");
      panel.querySelector(".composer").style.display = "none";
    });
    window.addEventListener("pagehide", function () { if (pollTimer) window.clearInterval(pollTimer); });
  });
})();
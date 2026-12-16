// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

// Ask Walrus AI — the self-hosted docs assistant widget (replaces the Kapa
// widget). A right-side sidebar that posts questions to the same-origin
// /api/ask function and shows the answer with its sources. Exposes
// window.DocsAssistant.{open,close,toggle}; toggles `ask-ai-open` on <html>
// so the existing layout-shift CSS applies. No external service, no bundle.

if (typeof window !== "undefined") {
  const OPEN_CLASS = "ask-ai-open";
  const EXAMPLES = [
    "How do I store a blob on Walrus?",
    "What is erasure coding in Walrus?",
    "How much does storage cost?",
  ];
  const history = []; // prior user questions, for follow-up context
  let panel, log, input, built = false;

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  function injectStyles() {
    const css = `
.dai-panel{position:fixed;top:0;right:0;height:100%;width:min(420px,100vw);display:flex;flex-direction:column;
  background:var(--ifm-background-surface-color,#fff);border-left:1px solid var(--ifm-color-emphasis-200,#dadde1);
  box-shadow:-8px 0 24px rgba(0,0,0,.12);z-index:1000;transform:translateX(100%);transition:transform .2s ease;}
html.${OPEN_CLASS} .dai-panel{transform:translateX(0);}
.dai-head{display:flex;align-items:center;gap:8px;padding:14px 16px;border-bottom:1px solid var(--ifm-color-emphasis-200,#dadde1);}
.dai-head strong{font-size:15px;}
.dai-close{margin-left:auto;background:none;border:0;cursor:pointer;font-size:20px;line-height:1;color:var(--ifm-color-emphasis-600,#636771);}
.dai-log{flex:1;overflow-y:auto;padding:16px;display:flex;flex-direction:column;gap:14px;}
.dai-msg{font-size:14px;line-height:1.55;}
.dai-user{align-self:flex-end;max-width:85%;background:var(--ifm-color-primary,#37c3b0);color:#fff;padding:8px 12px;border-radius:12px 12px 2px 12px;white-space:pre-wrap;}
.dai-bot{align-self:flex-start;max-width:100%;}
.dai-bot p{margin:0 0 8px;white-space:pre-wrap;}
.dai-srcs{margin-top:6px;font-size:12.5px;}
.dai-srcs a{display:block;color:var(--ifm-color-primary,#1f9d91);text-decoration:none;padding:2px 0;}
.dai-srcs a:hover{text-decoration:underline;}
.dai-hint{color:var(--ifm-color-emphasis-600,#636771);font-size:13px;}
.dai-eg{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px;}
.dai-eg button{font-size:12.5px;border:1px solid var(--ifm-color-emphasis-300,#c9ccd1);background:none;color:inherit;
  border-radius:999px;padding:4px 10px;cursor:pointer;}
.dai-form{display:flex;gap:8px;padding:12px 16px;border-top:1px solid var(--ifm-color-emphasis-200,#dadde1);}
.dai-form textarea{flex:1;resize:none;font:inherit;font-size:14px;padding:8px 10px;border-radius:8px;
  border:1px solid var(--ifm-color-emphasis-300,#c9ccd1);background:var(--ifm-background-color,#fff);color:inherit;max-height:120px;}
.dai-form button{border:0;background:var(--ifm-color-primary,#37c3b0);color:#fff;border-radius:8px;padding:0 14px;cursor:pointer;font-weight:600;}
.dai-form button:disabled{opacity:.5;cursor:default;}`;
    const el = document.createElement("style");
    el.textContent = css;
    document.head.appendChild(el);
  }

  function build() {
    if (built) return;
    injectStyles();
    panel = document.createElement("div");
    panel.className = "dai-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Ask Walrus AI");
    panel.innerHTML = `
      <div class="dai-head"><img src="/img/logo.svg" alt="" width="18" height="18"><strong>Ask Walrus AI</strong>
        <button class="dai-close" aria-label="Close">&times;</button></div>
      <div class="dai-log"></div>
      <form class="dai-form"><textarea rows="1" placeholder="Ask me anything about Walrus…"></textarea>
        <button type="submit">Ask</button></form>`;
    document.body.appendChild(panel);
    log = panel.querySelector(".dai-log");
    input = panel.querySelector("textarea");
    panel.querySelector(".dai-close").addEventListener("click", close);
    panel.querySelector(".dai-form").addEventListener("submit", onSubmit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSubmit(e); }
    });
    greet();
    built = true;
  }

  function greet() {
    const wrap = document.createElement("div");
    wrap.className = "dai-msg dai-bot";
    wrap.innerHTML = `<p class="dai-hint">Hi! I answer from the Walrus documentation and link my sources. Try:</p>
      <div class="dai-eg">${EXAMPLES.map((q) => `<button type="button">${esc(q)}</button>`).join("")}</div>`;
    wrap.querySelectorAll(".dai-eg button").forEach((b) =>
      b.addEventListener("click", () => { input.value = b.textContent; onSubmit(new Event("x")); }));
    log.appendChild(wrap);
  }

  function addUser(text) {
    const el = document.createElement("div");
    el.className = "dai-msg dai-user";
    el.textContent = text;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
  }

  function addBot(html) {
    const el = document.createElement("div");
    el.className = "dai-msg dai-bot";
    el.innerHTML = html;
    log.appendChild(el);
    log.scrollTop = log.scrollHeight;
    return el;
  }

  async function onSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const q = (input.value || "").trim();
    if (!q) return;
    input.value = "";
    addUser(q);
    const thinking = addBot(`<p class="dai-hint">Thinking…</p>`);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: q, history: history.slice(-4) }),
      });
      if (res.status === 429) { thinking.innerHTML = `<p class="dai-hint">You're asking a bit fast — give it a moment and try again.</p>`; return; }
      if (res.status === 503) { thinking.innerHTML = `<p class="dai-hint">The assistant is at capacity right now. Please try again later.</p>`; return; }
      if (!res.ok) { thinking.innerHTML = `<p class="dai-hint">Something went wrong answering that. Please try again.</p>`; return; }
      const data = await res.json();
      history.push(q);
      const srcs = (data.citations || [])
        .map((c) => `<a href="${esc(c.url)}" title="${esc(c.quote || "")}">${esc(c.url)}</a>`)
        .join("");
      thinking.innerHTML =
        `<p>${esc(data.answer || "I couldn't find an answer in the docs.")}</p>` +
        (srcs ? `<div class="dai-srcs"><strong>Sources</strong>${srcs}</div>` : "");
      log.scrollTop = log.scrollHeight;
    } catch {
      thinking.innerHTML = `<p class="dai-hint">Couldn't reach the assistant. Please try again.</p>`;
    }
  }

  function open(prefill) {
    build();
    document.documentElement.classList.add(OPEN_CLASS);
    if (prefill) input.value = prefill;
    setTimeout(() => input && input.focus(), 50);
  }
  function close() { document.documentElement.classList.remove(OPEN_CLASS); }
  function toggle() { document.documentElement.classList.contains(OPEN_CLASS) ? close() : open(); }

  window.DocsAssistant = { open, close, toggle };
}

// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

// Ask Walrus AI — the self-hosted docs assistant widget (replaces the Kapa
// widget). A right-side sidebar that posts questions to the same-origin
// /api/ask function and renders the answer (as markdown) with its sources.
// Exposes window.DocsAssistant.{open,close,toggle}; toggles `ask-ai-open` on
// <html> so the existing layout-shift CSS applies. No external service.

if (typeof window !== "undefined") {
  const OPEN_CLASS = "ask-ai-open";
  const EXAMPLES = [
    "How do I store a blob on Walrus?",
    "What is erasure coding?",
    "How much does storage cost?",
  ];
  const history = [];
  let panel, log, input, built = false;

  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // --- minimal, safe markdown -> HTML (input is escaped first) ---
  function mdToHtml(src) {
    const stash = [];
    let s = esc(src);
    s = s.replace(/```(\w+)?\n?([\s\S]*?)```/g, (_, _l, body) => {
      stash.push(`<pre class="dai-pre"><code>${body.replace(/\n+$/, "")}</code></pre>`);
      return `\u0000${stash.length - 1}\u0000`;
    });
    s = s.replace(/`([^`]+)`/g, (_, c) => { stash.push(`<code class="dai-code">${c}</code>`); return `\u0000${stash.length - 1}\u0000`; });
    s = s.replace(/\[([^\]]+)\]\((https?:[^)\s]+|\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    const blocks = s.split(/\n{2,}/).map((block) => {
      const lines = block.split("\n").filter((l) => l.trim() !== "");
      if (!lines.length) return "";
      if (/^\u0000\d+\u0000$/.test(block.trim())) return block;
      if (lines.every((l) => /^\s*[-*]\s+/.test(l)))
        return "<ul>" + lines.map((l) => `<li>${l.replace(/^\s*[-*]\s+/, "")}</li>`).join("") + "</ul>";
      if (lines.every((l) => /^\s*\d+\.\s+/.test(l)))
        return "<ol>" + lines.map((l) => `<li>${l.replace(/^\s*\d+\.\s+/, "")}</li>`).join("") + "</ol>";
      if (/^#{1,6}\s+/.test(lines[0]))
        return `<p class="dai-ph">${lines[0].replace(/^#{1,6}\s+/, "")}</p>` +
          (lines.length > 1 ? `<p>${lines.slice(1).join(" ")}</p>` : "");
      return `<p>${lines.join(" ")}</p>`;
    });
    return blocks.join("").replace(/\u0000(\d+)\u0000/g, (_, i) => stash[i]);
  }

  function injectStyles() {
    const css = `
.dai-panel{
  --dai-bg:#14171c; --dai-head:#1a1e25; --dai-fg:#eef1f4; --dai-soft:#9aa3ad;
  --dai-border:#2a3139; --dai-accent:#37c3b0; --dai-link:#63d6c6;
  --dai-user-bg:#37c3b0; --dai-user-fg:#06231f; --dai-code-bg:#0d1014; --dai-chip:#232a33;
  position:fixed;top:0;right:0;height:100%;width:min(440px,100vw);display:flex;flex-direction:column;
  background:var(--dai-bg);color:var(--dai-fg);border-left:1px solid var(--dai-border);
  box-shadow:-10px 0 40px rgba(0,0,0,.35);z-index:1000;transform:translateX(100%);transition:transform .22s ease;
  font-size:14.5px;line-height:1.62;}
html[data-theme='light'] .dai-panel{
  --dai-bg:#ffffff; --dai-head:#f6f8f9; --dai-fg:#1b2530; --dai-soft:#5c6670;
  --dai-border:#e4e8ec; --dai-accent:#13a394; --dai-link:#0f8276;
  --dai-user-bg:#37c3b0; --dai-user-fg:#06231f; --dai-code-bg:#f1f4f6; --dai-chip:#eef1f4;
  box-shadow:-10px 0 40px rgba(0,0,0,.12);}
html.${OPEN_CLASS} .dai-panel{transform:translateX(0);}

.dai-head{display:flex;align-items:center;gap:9px;padding:15px 18px;border-bottom:1px solid var(--dai-border);flex:none;}
.dai-head strong{font-size:15.5px;font-weight:650;letter-spacing:.01em;}
.dai-close{margin-left:auto;background:none;border:0;cursor:pointer;font-size:22px;line-height:1;
  color:var(--dai-soft);padding:0 2px;border-radius:6px;}
.dai-close:hover{color:var(--dai-fg);}

.dai-log{flex:1;overflow-y:auto;padding:18px;display:flex;flex-direction:column;gap:18px;}
.dai-msg{max-width:100%;}
.dai-user{align-self:flex-end;max-width:85%;background:var(--dai-user-bg);color:var(--dai-user-fg);
  padding:9px 13px;border-radius:14px 14px 3px 14px;white-space:pre-wrap;font-weight:500;}
.dai-bot{align-self:flex-start;}
.dai-answer p{margin:0 0 11px;}
.dai-answer p:last-child{margin-bottom:0;}
.dai-answer .dai-ph{font-weight:650;margin-top:4px;}
.dai-answer ul,.dai-answer ol{margin:0 0 11px;padding-left:20px;}
.dai-answer li{margin:3px 0;}
.dai-answer a{color:var(--dai-link);text-decoration:underline;text-underline-offset:2px;}
.dai-code{background:var(--dai-code-bg);border:1px solid var(--dai-border);border-radius:5px;
  padding:1px 5px;font-size:.88em;font-family:ui-monospace,Menlo,monospace;}
.dai-pre{background:var(--dai-code-bg);border:1px solid var(--dai-border);border-radius:9px;
  padding:12px 13px;overflow-x:auto;margin:0 0 11px;}
.dai-pre code{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;line-height:1.5;white-space:pre;}

.dai-srcs{margin-top:14px;border-top:1px solid var(--dai-border);padding-top:11px;}
.dai-srcs-h{font-size:11px;font-weight:700;letter-spacing:.07em;text-transform:uppercase;color:var(--dai-soft);margin-bottom:7px;}
.dai-src{display:flex;align-items:center;gap:8px;color:var(--dai-link);text-decoration:none;
  font-size:13px;padding:5px 8px;border-radius:7px;margin:0 -8px;}
.dai-src:hover{background:var(--dai-chip);}
.dai-src svg{flex:none;opacity:.85;}
.dai-src span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}

.dai-hint{color:var(--dai-soft);}
.dai-eg{display:flex;flex-wrap:wrap;gap:7px;margin-top:11px;}
.dai-eg button{font-size:13px;border:1px solid var(--dai-border);background:var(--dai-chip);color:var(--dai-fg);
  border-radius:999px;padding:6px 12px;cursor:pointer;transition:border-color .15s;}
.dai-eg button:hover{border-color:var(--dai-accent);}

.dai-form{display:flex;gap:9px;padding:14px 16px;border-top:1px solid var(--dai-border);flex:none;align-items:flex-end;}
.dai-form textarea{flex:1;resize:none;font:inherit;font-size:14.5px;line-height:1.5;padding:10px 12px;border-radius:11px;
  border:1px solid var(--dai-border);background:var(--dai-bg);color:var(--dai-fg);max-height:132px;outline:none;}
.dai-form textarea:focus{border-color:var(--dai-accent);}
.dai-form textarea::placeholder{color:var(--dai-soft);}
.dai-send{border:0;background:var(--dai-accent);color:var(--dai-user-fg);border-radius:11px;padding:0 16px;height:42px;
  cursor:pointer;font-weight:650;font-size:14px;flex:none;}
.dai-send:disabled{opacity:.45;cursor:default;}

.dai-dots{display:inline-flex;gap:4px;}
.dai-dots i{width:6px;height:6px;border-radius:50%;background:var(--dai-soft);animation:dai-b 1s infinite;}
.dai-dots i:nth-child(2){animation-delay:.15s;} .dai-dots i:nth-child(3){animation-delay:.3s;}
@keyframes dai-b{0%,60%,100%{opacity:.25;transform:translateY(0);}30%{opacity:1;transform:translateY(-3px);}}
@media (prefers-reduced-motion:reduce){.dai-panel{transition:none;}.dai-dots i{animation:none;}}`;
    const el = document.createElement("style");
    el.textContent = css;
    document.head.appendChild(el);
  }

  const DOC_ICON =
    '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4"><path d="M4 1.5h5L13 5.5V14.5H4z" stroke-linejoin="round"/><path d="M9 1.5V5.5H13" stroke-linejoin="round"/></svg>';

  function build() {
    if (built) return;
    injectStyles();
    panel = document.createElement("div");
    panel.className = "dai-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Ask Walrus AI");
    panel.innerHTML = `
      <div class="dai-head"><img src="/img/logo.svg" alt="" width="19" height="19"><strong>Ask Walrus AI</strong>
        <button class="dai-close" aria-label="Close">&times;</button></div>
      <div class="dai-log"></div>
      <form class="dai-form"><textarea rows="1" placeholder="Ask about Walrus…"></textarea>
        <button type="submit" class="dai-send">Ask</button></form>`;
    document.body.appendChild(panel);
    log = panel.querySelector(".dai-log");
    input = panel.querySelector("textarea");
    panel.querySelector(".dai-close").addEventListener("click", close);
    panel.querySelector(".dai-form").addEventListener("submit", onSubmit);
    input.addEventListener("input", () => { input.style.height = "auto"; input.style.height = Math.min(input.scrollHeight, 132) + "px"; });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSubmit(e); } });
    greet();
    built = true;
  }

  function greet() {
    const wrap = document.createElement("div");
    wrap.className = "dai-msg dai-bot";
    wrap.innerHTML = `<div class="dai-answer"><p class="dai-hint">Hi! I answer from the Walrus documentation and link my sources. Try one of these:</p></div>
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
    scroll();
  }

  function addBot(html) {
    const el = document.createElement("div");
    el.className = "dai-msg dai-bot";
    el.innerHTML = html;
    log.appendChild(el);
    scroll();
    return el;
  }

  const scroll = () => { log.scrollTop = log.scrollHeight; };

  async function onSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    const q = (input.value || "").trim();
    if (!q) return;
    input.value = "";
    input.style.height = "auto";
    addUser(q);
    const thinking = addBot(`<div class="dai-answer"><span class="dai-dots"><i></i><i></i><i></i></span></div>`);
    try {
      const res = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ question: q, history: history.slice(-4) }),
      });
      if (res.status === 429) return void (thinking.innerHTML = `<div class="dai-answer"><p class="dai-hint">You're asking a bit fast — give it a moment and try again.</p></div>`);
      if (res.status === 503) return void (thinking.innerHTML = `<div class="dai-answer"><p class="dai-hint">The assistant is at capacity right now. Please try again shortly.</p></div>`);
      if (!res.ok) return void (thinking.innerHTML = `<div class="dai-answer"><p class="dai-hint">Something went wrong answering that. Please try again.</p></div>`);
      const data = await res.json();
      history.push(q);
      const srcs = (data.citations || [])
        .map((c) => `<a class="dai-src" href="${esc(c.url)}" target="_blank" rel="noopener">${DOC_ICON}<span>${esc(c.title || c.url)}</span></a>`)
        .join("");
      thinking.innerHTML =
        `<div class="dai-answer">${mdToHtml(data.answer || "I couldn't find an answer in the docs.")}</div>` +
        (srcs ? `<div class="dai-srcs"><div class="dai-srcs-h">Sources</div>${srcs}</div>` : "");
      scroll();
    } catch {
      thinking.innerHTML = `<div class="dai-answer"><p class="dai-hint">Couldn't reach the assistant. Please try again.</p></div>`;
    }
  }

  function open(prefill) {
    build();
    document.documentElement.classList.add(OPEN_CLASS);
    if (prefill) input.value = prefill;
    setTimeout(() => input && input.focus(), 60);
  }
  function close() { document.documentElement.classList.remove(OPEN_CLASS); }
  function toggle() { document.documentElement.classList.contains(OPEN_CLASS) ? close() : open(); }

  window.DocsAssistant = { open, close, toggle };
}

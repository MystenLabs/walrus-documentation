/**
 * The chat widget's script and a demo page, served by the assistant's own
 * server: GET /widget.js and GET /demo?site=sui.
 *
 * The widget is plain browser JavaScript in ../widget/: markdown.js (the safe
 * renderer), core.js (stream parsing and state) and widget.js (the panel).
 * The first two are ES modules so the tests can import them; for the browser
 * they are concatenated into one IIFE with their `export` keywords removed.
 * No build step and no framework.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_ROOT } from "./config";
import { isSiteId, SITES, type SiteId } from "./sites";

const WIDGET_DIR = join(PACKAGE_ROOT, "widget");

/** reCAPTCHA Enterprise site keys are 40 characters of letters, digits, `-` and `_`. */
export const RECAPTCHA_SITE_KEY = /^[\w-]{20,64}$/;

/**
 * The bundle, with the reCAPTCHA site key the widget gets tokens for (ASSISTANT_RECAPTCHA_SITE_KEY):
 * empty for none, as locally, where nothing checks them.
 */
export function buildWidgetBundle(dir = WIDGET_DIR, opts: { recaptchaSiteKey?: string } = {}): string {
  const part = (name: string) => readFileSync(join(dir, name), "utf8").replace(/^export\s+(?=(async\s+)?function|const|let|class)/gm, "");
  const key = opts.recaptchaSiteKey ?? "";
  if (key && !RECAPTCHA_SITE_KEY.test(key)) throw new Error("ASSISTANT_RECAPTCHA_SITE_KEY is not a reCAPTCHA site key");
  return [
    "/* Docs assistant widget. Source: assistant/widget/ in MystenLabs/docs-data-dashboard. */",
    "(function () {",
    '"use strict";',
    `const RECAPTCHA_SITE_KEY = ${JSON.stringify(key)};`,
    part("markdown.js"),
    part("core.js"),
    part("widget.js"),
    "})();",
    "",
  ].join("\n");
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * The settings docs.sui.io gives Kapa's widget today (sui-docs sites/sui/docusaurus.config.js), under the same
 * attribute names, so the demo looks as the pilot will; the MCP menu points at this server's own /mcp.
 */
function extras(site: SiteId): string {
  const common = ` data-mcp-url="/mcp" data-mcp-name="${esc(site)}-docs"`;
  if (site !== "sui") return `${common} data-mcp-button-text="Use the ${esc(SITES[site].label)} MCP server"`;
  const attrs: Record<string, string> = {
    "data-modal-title": "Ask Sui AI",
    "data-project-color": "#298DFF",
    "data-modal-ask-ai-input-placeholder": "Ask me anything about Sui!",
    "data-modal-example-questions": "How do I deploy to Sui?,What is Mysticeti?,What are object ownership types for Sui Move?,What are programmable transaction blocks (PTBs)?",
    "data-chat-disclaimer": "**New:** Install [Sui Agent Skills](https://docs.sui.io/skills) to supercharge your AI coding agent with Sui expertise.",
    "data-mcp-button-text": "Use Sui MCP Server",
  };
  return common + Object.entries(attrs).map(([k, v]) => ` ${k}="${esc(v)}"`).join("");
}

/**
 * A plain page that embeds the widget the way a docs site would, for local
 * testing. With `pilot`, it embeds it as the docs.sui.io pilot does: no
 * launcher, cohort "demo", and the page's own button and search box calling
 * window.DocsAssistant.open.
 */
export function demoPage(siteParam: string | null, themeParam: string | null, pilot = false): string {
  const site: SiteId = isSiteId(siteParam) ? siteParam : "sui";
  const theme = themeParam === "light" || themeParam === "dark" ? themeParam : "auto";
  const links = (Object.keys(SITES) as SiteId[])
    .map((s) => (s === site ? `<strong>${esc(SITES[s].label)}</strong>` : `<a href="/demo?site=${encodeURIComponent(s)}">${esc(SITES[s].label)}</a>`))
    .join(" · ");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Docs assistant demo</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #222; }
  @media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { --bg: #121417; --fg: #ddd; } }
  :root[data-theme="dark"] { --bg: #121417; --fg: #ddd; }
  body { margin: 0; padding: 32px 16px; background: var(--bg); color: var(--fg); font: 16px/1.6 Georgia, serif; }
  main { max-width: 720px; margin: 0 auto; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  /* Hostile host styles: the widget must not pick these up. */
  button { background: hotpink !important; font-family: "Comic Sans MS", cursive !important; }
  p, li { letter-spacing: .08em; }
</style>
</head>
<body>
<main>
  <h1>Docs assistant demo: ${esc(SITES[site].label)}</h1>
  <p>Sites: ${links}</p>
  <p>Page theme: <button type="button" id="theme">toggle data-theme</button> (current: <span id="cur">none</span>). The widget follows the page's <code>data-theme</code> attribute, else the system setting.</p>
  <p>This page sets deliberately ugly global styles for buttons and paragraphs; the widget's shadow root keeps them out.</p>
  <p>Embed code:</p>
  <pre>&lt;script src="${"{ASSISTANT_ORIGIN}"}/widget.js" data-site="${esc(site)}"${pilot ? ' data-launcher="none" data-cohort="demo"' : ""} async&gt;&lt;/script&gt;</pre>
  ${pilot
    ? `<p>Pilot mode: the page opens the panel itself, as docs.sui.io's "Ask Sui AI" buttons will. <a href="/demo?site=${encodeURIComponent(site)}">Back to the launcher</a>.</p>
  <form id="ask"><input id="q" placeholder="Search or ask" aria-label="Question"> <button type="submit">Ask Sui AI</button></form>`
    : `<p><a href="/demo?site=${encodeURIComponent(site)}&amp;pilot=1">Pilot mode</a>: no launcher; the page's own button opens the panel.</p>`}
</main>
<script>
  document.getElementById("theme").addEventListener("click", function () {
    var r = document.documentElement, next = r.getAttribute("data-theme") === "dark" ? "light" : "dark";
    r.setAttribute("data-theme", next);
    document.getElementById("cur").textContent = next;
  });
  // Preview: ?open=1 opens the panel once the widget is ready, and &tab=history or &tab=connect opens that tab, for screenshots.
  window.addEventListener("docs-assistant:ready", function () {
    var q = new URLSearchParams(location.search);
    if (q.get("open") !== "1" || !window.DocsAssistant) return;
    window.DocsAssistant.open();
    var tab = q.get("tab");
    if (tab) {
      var host = document.getElementById("docs-assistant-widget");
      var b = host && host.shadowRoot && host.shadowRoot.querySelector('.tab[data-tab="' + tab.replace(/[^a-z]/g, "") + '"]');
      if (b) b.click();
    }
  });
  var ask = document.getElementById("ask");
  if (ask) ask.addEventListener("submit", function (e) {
    e.preventDefault();
    if (window.DocsAssistant) window.DocsAssistant.open(document.getElementById("q").value);
  });
</script>
<script src="/widget.js" data-site="${esc(site)}" data-theme="${theme}"${pilot ? ' data-launcher="none" data-cohort="demo"' : ""}${extras(site)} async></script>
</body>
</html>
`;
}

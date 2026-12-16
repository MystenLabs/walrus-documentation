/**
 * A website's pages as the Markdown copies it publishes (11 December 2026). sui.io and walrus.xyz serve every page
 * at its URL plus `.md` (www.sui.io/blog/sui-vs-solana-... -> ...solana-....md), with frontmatter: title,
 * description, datePublished, canonical. Kapa answers from both sites, the blogs above all (804 of its Sui answers'
 * links went to www.sui.io/blog), and sui.io's robots.txt invites AI input ("Cite us. Use us as input.").
 *
 * The pages come from the site's sitemap, filtered by the section's include and exclude patterns. Each is saved to
 * `<dir>/<path>.md` with its canonical URL in the frontmatter; a manifest keeps each page's sitemap lastmod, so a
 * refresh fetches only what changed (a page with no lastmod is fetched again) and deletes what left the sitemap.
 * Only blog posts have Markdown copies; landing pages (sui.io/hashi, /mysticeti, /gaming, walrus.xyz/about) 404
 * at `.md`, so for them the page's HTML is reduced to Markdown (htmlToMarkdown): its main content's headings,
 * paragraphs and list items, without scripts, navigation, header or footer.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export interface WebSource {
  /** The sitemap, or a sitemap index of sitemaps. */
  sitemap: string;
  /** Page URLs to keep (tested on the full URL). */
  include: RegExp;
  exclude?: RegExp;
}

interface Manifest {
  pages: Record<string, { lastmod: string; file: string }>;
}

const UA = "MystenDocsAssistant/1.0 (+https://github.com/MystenLabs/docs-data-dashboard)";

async function get(url: string, timeoutMs = 20_000): Promise<Response> {
  return fetch(url, { headers: { "user-agent": UA, accept: "text/markdown, text/plain;q=0.9, */*;q=0.1" }, signal: AbortSignal.timeout(timeoutMs), redirect: "follow" });
}

/** Every page URL in a sitemap (following a sitemap index one level), with its lastmod when given. */
export async function readSitemap(url: string): Promise<Array<{ url: string; lastmod: string }>> {
  const res = await get(url);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const xml = await res.text();
  const entries = [...xml.matchAll(/<(url|sitemap)>([\s\S]*?)<\/\1>/g)].map(([, kind, body]) => ({
    kind,
    loc: (/<loc>\s*([^<]+?)\s*<\/loc>/.exec(body)?.[1] ?? "").replace(/&amp;/g, "&"),
    lastmod: /<lastmod>\s*([^<]+?)\s*<\/lastmod>/.exec(body)?.[1] ?? "",
  }));
  const out: Array<{ url: string; lastmod: string }> = [];
  for (const e of entries) {
    if (!e.loc) continue;
    if (e.kind === "sitemap") out.push(...(await readSitemap(e.loc)));
    else out.push({ url: e.loc, lastmod: e.lastmod });
  }
  return out;
}

/** The page's Markdown copy: the URL without its trailing slash, plus `.md`. */
export function markdownUrl(url: string): string {
  const u = new URL(url);
  const path = u.pathname.replace(/\/+$/, "");
  return `${u.origin}${path || "/index"}.md`;
}

/** Where a page is saved: its path under `dir`, `index.md` for the root. */
export function fileFor(url: string): string {
  const path = new URL(url).pathname.replace(/\/+$/, "").replace(/^\/+/, "");
  return `${path || "index"}.md`.replace(/[^\w./-]/g, "_");
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…" };

function decode(t: string): string {
  return t.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m);
}

/**
 * A landing page's HTML as Markdown: its title and description as frontmatter, then the headings, paragraphs and
 * list items of its <main> (or <body>), in order. Scripts, styles, navigation, header, footer and forms are
 * dropped. Null when nothing readable is left.
 */
export function htmlToMarkdown(html: string): string | null {
  const meta = (name: string) => new RegExp(`<meta[^>]+(?:name|property)=["']${name}["'][^>]*content=["']([^"']*)["']`, "i").exec(html)?.[1];
  const title = decode(meta("og:title") ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim();
  const description = decode(meta("description") ?? meta("og:description") ?? "").replace(/\s+/g, " ").trim();
  let body = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? /<body[\s\S]*?<\/body>/i.exec(html)?.[0] ?? html;
  body = body.replace(/<(script|style|noscript|svg|nav|header|footer|form|template|iframe)\b[\s\S]*?<\/\1>/gi, " ");
  const out: string[] = [];
  for (const m of body.matchAll(/<(h[1-4]|p|li|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const tag = m[1].toLowerCase();
    const text = decode(m[2].replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
    if (!text || (out.length && out.at(-1)!.endsWith(text))) continue;
    out.push(tag[0] === "h" ? `${"#".repeat(Math.max(2, Number(tag[1])))} ${text}` : tag === "li" ? `- ${text}` : text);
  }
  const words = out.join(" ").split(/\s+/).length;
  if (words < 40) return null;
  const esc = (v: string) => JSON.stringify(v);
  return `---\ntitle: ${esc(title)}\ndescription: ${esc(description)}\n---\n\n# ${title}\n\n${out.join("\n\n")}\n`;
}

/** Puts the page's canonical URL in its frontmatter (adding frontmatter when there is none), so the index cites it. */
export function withCanonical(markdown: string, url: string): string {
  if (markdown.startsWith("---")) {
    const end = markdown.indexOf("\n---", 3);
    if (end > 0) {
      const head = markdown.slice(0, end);
      return /\ncanonical:/.test(head) ? markdown : `${head}\ncanonical: ${url}${markdown.slice(end)}`;
    }
  }
  return `---\ncanonical: ${url}\n---\n\n${markdown}`;
}

/**
 * Bring `dir` up to the site's sitemap: fetch new and changed pages' Markdown, delete pages gone from it. Returns
 * counts. A page that fails is left as it was (or absent), and counted.
 */
export async function syncWeb(source: WebSource, dir: string, opts: { concurrency?: number; log?: (s: string) => void } = {}): Promise<{ pages: number; fetched: number; failed: number; removed: number }> {
  mkdirSync(dir, { recursive: true });
  const manifestPath = join(dir, ".manifest.json");
  let manifest: Manifest = { pages: {} };
  try { manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest; } catch { /* first sync */ }
  const wanted = (await readSitemap(source.sitemap)).filter((p) => source.include.test(p.url) && !source.exclude?.test(p.url));
  const keep = new Set(wanted.map((p) => p.url));
  let removed = 0;
  for (const [url, entry] of Object.entries(manifest.pages)) {
    if (keep.has(url)) continue;
    rmSync(join(dir, entry.file), { force: true });
    delete manifest.pages[url];
    removed++;
  }
  const todo = wanted.filter((p) => !manifest.pages[p.url] || !p.lastmod || manifest.pages[p.url].lastmod !== p.lastmod || !existsSync(join(dir, manifest.pages[p.url].file)));
  let fetched = 0, failed = 0, next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      try {
        const res = await get(markdownUrl(p.url));
        let markdown: string | null = null;
        if (res.ok && /markdown|text\/plain/.test(res.headers.get("content-type") ?? "")) markdown = await res.text();
        else {
          // No Markdown copy (a landing page): the page itself, reduced to Markdown.
          const page = await get(p.url);
          if (page.ok && /html/.test(page.headers.get("content-type") ?? "")) markdown = htmlToMarkdown(await page.text());
        }
        if (!markdown) { failed++; continue; }
        const file = fileFor(p.url);
        mkdirSync(dirname(join(dir, file)), { recursive: true });
        writeFileSync(join(dir, file), withCanonical(markdown, p.url));
        manifest.pages[p.url] = { lastmod: p.lastmod, file };
        fetched++;
      } catch {
        failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(opts.concurrency ?? 6, todo.length || 1) }, worker));
  writeFileSync(manifestPath, JSON.stringify(manifest));
  opts.log?.(`${new URL(source.sitemap).host}: ${Object.keys(manifest.pages).length} pages (${fetched} fetched, ${failed} failed, ${removed} removed)`);
  return { pages: Object.keys(manifest.pages).length, fetched, failed, removed };
}

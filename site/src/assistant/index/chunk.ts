/**
 * Pages to passages: one per heading section, long sections cut on paragraph
 * breaks, the same unit tools/pi-evals/src/local-docs.ts uses. A docs claim is
 * almost always scoped to one heading, and a passage that size is short enough
 * that a quote from it pins down something specific.
 *
 * Unlike local-docs.ts each passage keeps the page URL with the heading's
 * anchor, so an answer can link to the exact section it relies on.
 */
import { createHash } from "node:crypto";
import { HEADING_GAP } from "./mdx";

/** Shorter than this is a heading or a stub, not evidence. */
export const MIN_PASSAGE_CHARS = 80;
/** Long enough for a code fence and its explanation. */
export const MAX_PASSAGE_CHARS = 1800;

export interface Passage {
  /** Stable across rebuilds of unchanged content. */
  id: string;
  site: string;
  section: string;
  url: string;
  /** Source file, relative to the section root. */
  path: string;
  /** Page title. */
  title: string;
  /** Section heading, empty for text before the first heading. */
  heading: string;
  text: string;
  /**
   * Words that help find the passage but are not part of it, so they are
   * never quoted: the parent headings, the commands and flags its code uses,
   * and the page's frontmatter description, keywords and questions.
   */
  context?: string;
  /** CLI commands the passage runs, with their flags. Weighted like headings for search. */
  commands?: string[];
}

/**
 * The anchor Docusaurus gives a heading: github-slugger rules, plus the
 * explicit `{#custom-id}` syntax. Returns the heading text without the id.
 */
export function slugify(heading: string): { text: string; anchor: string } {
  const custom = heading.match(/\s*\{#([\w-]+)\}\s*$/);
  const raw = custom ? heading.slice(0, custom.index) : heading;
  const text = raw.split(HEADING_GAP).join("").replace(/[*~]/g, "").replace(/`([^`]*)`/g, "$1").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").trim();
  if (custom) return { text, anchor: custom[1] };
  const plain = raw.split(HEADING_GAP).join("").trimStart()
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/[*~]/g, "");
  const anchor = plain
    .toLowerCase()
    // github-slugger keeps letters, numbers, spaces, hyphens and underscores.
    .replace(/[^\p{L}\p{N}\p{M} _-]/gu, "")
    .replace(/ /g, "-");
  return { text, anchor };
}

/**
 * Split on blank lines, but never inside a code fence: a fence cut in half reads
 * as two broken examples.
 */
function blocks(text: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const m = line.match(/^(`{3,}|~{3,})/);
    if (m) fence = fence === null ? m[1] : (line.trim().replace(/[`~]/g, "") === "" && line.startsWith(fence) ? null : fence);
    if (fence === null && !m && line.trim() === "") {
      if (current.length) out.push(current.join("\n"));
      current = [];
    } else {
      current.push(line);
    }
  }
  if (current.length) out.push(current.join("\n"));
  return out;
}

export function cut(text: string, max = MAX_PASSAGE_CHARS): string[] {
  if (text.length <= max) return [text];
  const chunks: string[] = [];
  let current = "";
  for (const block of blocks(text)) {
    if (current && current.length + block.length + 2 > max) {
      chunks.push(current.trim());
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

function passageId(site: string, url: string, n: number, text: string): string {
  return createHash("sha1").update(`${site}\n${url}\n${n}\n${text}`).digest("hex").slice(0, 12);
}

export interface PageMeta {
  site: string;
  section: string;
  /** Page URL without anchor. */
  url: string;
  path: string;
  /** Frontmatter title, if any. The first H1 is used otherwise. */
  title?: string;
  /** Page-level search context: frontmatter description, keywords, questions. */
  context?: string;
}

/**
 * CLI commands a passage shows, with their flags: "walrus store-quilt --paths
 * --epochs". Indexed so a question that names the command ("walrus read",
 * "store-quilt", "sui client gas") finds the section that runs it.
 */
export function extractCommands(text: string): string[] {
  const out = new Set<string>();
  // One line at a time: [ \t] rather than \s, so a command never runs into the next line.
  const re = /(?:^|\n|`)[ \t]*\$?[ \t]*((?:walrus|sui|site-builder|oyster-cli|oyster|suiup|memwal|hashi)(?:[ \t]+(?!-)[a-z][\w-]*){1,2})((?:[ \t]+(?:--?[a-z][\w-]*|<[^>\n]*>|[^\s`]+))*)/g;
  for (const m of text.matchAll(re)) {
    const flags = [...new Set(m[2].match(/--[a-z][\w-]*/g) ?? [])];
    out.add([m[1].replace(/\s+/g, " ").trim(), ...flags].join(" "));
  }
  return [...out];
}

/** Split a cleaned Markdown page into passages. */
export function splitPage(markdown: string, meta: PageMeta): Passage[] {
  const sections: Array<{ heading: string; anchor: string; parents: string[]; lines: string[] }> = [{ heading: "", anchor: "", parents: [], lines: [] }];
  const used = new Map<string, number>();
  // Open headings by level, for each section's heading path ("Client > Gas").
  const stack: Array<{ level: number; text: string }> = [];
  let title = meta.title ?? "";
  let fence: string | null = null;
  for (const line of markdown.split("\n")) {
    const f = line.match(/^(`{3,}|~{3,})/);
    if (f) fence = fence === null ? f[1] : (line.startsWith(fence) && line.trim().replace(/[`~]/g, "") === "" ? null : fence);
    const h = fence === null && !f ? line.match(/^(#{1,6})\s+(\S.*?)\s*#*\s*$/) : null;
    if (!h) {
      sections[sections.length - 1].lines.push(line);
      continue;
    }
    const { text, anchor: base } = slugify(h[2]);
    const level = h[1].length;
    if (level === 1 && !title) title = text;
    // Docusaurus suffixes repeated anchors with -1, -2, ... in page order.
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    const anchor = seen ? `${base}-${seen}` : base;
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    const parents = stack.map((x) => x.text);
    if (level > 1) stack.push({ level, text });
    // The page's H1 is its title; text under it belongs to the top of the page.
    if (level === 1) sections.push({ heading: "", anchor: "", parents: [], lines: [] });
    else sections.push({ heading: text, anchor, parents, lines: [] });
  }
  if (!title) title = meta.path.replace(/\.(mdx?|md)$/, "").split("/").pop() ?? meta.path;

  const out: Passage[] = [];
  for (const s of sections) {
    const body = s.lines.join("\n").trim();
    if (!body) continue;
    const url = s.anchor ? `${meta.url}#${s.anchor}` : meta.url;
    cut(body).forEach((chunk, n) => {
      if (chunk.length < MIN_PASSAGE_CHARS) return;
      out.push({
        id: passageId(meta.site, url, n, chunk),
        site: meta.site,
        section: meta.section,
        url,
        path: meta.path,
        title,
        heading: s.heading,
        text: chunk,
        context: [s.parents.join(" > "), meta.context ?? ""].filter(Boolean).join("\n") || undefined,
        ...(() => {
          const commands = extractCommands(chunk);
          return commands.length ? { commands } : {};
        })(),
      });
    });
  }
  return out;
}

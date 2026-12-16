/**
 * Whole docs pages, rebuilt from the passage index, for the replay's grader.
 *
 * Snippets were not enough: a grader shown only the passages our retrieval
 * found marked every claim Kapa sourced from another part of a page (or from
 * another page) as unsupported. Whole pages, chosen from both answers' links
 * and the question's own top results, give both sides the same, wider
 * material.
 *
 * A page is its passages in index order, each under its heading. Stubs under
 * 80 characters are not in the index and so are not here either; at that size
 * they carry no claims worth grading.
 */
import type { Passage } from "./index/chunk";

export interface Page {
  url: string;
  title: string;
  text: string;
}

/**
 * One key per page whatever the link looks like: no anchor, query, trailing
 * slash, `.html` or `/index`, lower-case host. Kapa links and ours differ in
 * exactly these ways.
 */
export function pageKey(url: string): string {
  try {
    const u = new URL(url.trim());
    let path = u.pathname.replace(/\/index(\.html?)?$/, "").replace(/\.html?$/, "").replace(/\/+$/, "");
    if (!path) path = "";
    return `${u.host.toLowerCase()}${path}`;
  } catch {
    return url.trim().replace(/#.*$/, "").replace(/\/+$/, "");
  }
}

export function buildPages(passages: Passage[]): Map<string, Page> {
  const pages = new Map<string, Page & { seen: Set<string> }>();
  for (const p of passages) {
    const url = p.url.split("#")[0];
    const key = pageKey(url);
    let page = pages.get(key);
    if (!page) {
      page = { url, title: p.title, text: "", seen: new Set() };
      pages.set(key, page);
    }
    // A long section is several passages under one heading; print the heading once.
    const head = p.heading && !page.seen.has(p.heading) ? `## ${p.heading}\n\n` : "";
    if (p.heading) page.seen.add(p.heading);
    page.text += `${page.text ? "\n\n" : ""}${head}${p.text}`;
  }
  return new Map([...pages].map(([k, { url, title, text }]) => [k, { url, title, text }]));
}

/** Links in an answer's text, in order, without duplicates. */
export function extractUrls(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/https?:\/\/[^\s)\]>"'`]+/g)) {
    const url = m[0].replace(/[.,;:]+$/, "");
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

export const MAX_PAGES = 5;
export const MAX_CHARS = 40_000;

/**
 * Cut the longest pages until the total fits: every page longer than some
 * level L is cut to L, with L as high as the budget allows, so short pages
 * stay whole and long ones share the cut. Each cut keeps the start of the
 * page, which is where its title, summary and first sections are.
 */
export function fitPages(pages: Page[], maxChars = MAX_CHARS): Page[] {
  const total = pages.reduce((a, p) => a + p.text.length, 0);
  if (total <= maxChars) return pages.map((p) => ({ ...p }));
  let lo = 0;
  let hi = Math.max(...pages.map((p) => p.text.length));
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const used = pages.reduce((a, p) => a + Math.min(p.text.length, mid), 0);
    if (used <= maxChars) lo = mid;
    else hi = mid - 1;
  }
  return pages.map((p) => (p.text.length > lo ? { ...p, text: p.text.slice(0, lo) + "\n\n[page trimmed]" } : { ...p }));
}

export interface MaterialSources {
  /** Page URLs our answer cited. */
  ours: string[];
  /** URLs found in Kapa's answer. Only those that are pages in our index are used. */
  kapa: string[];
  /** Page URLs of the question's top passages, best first. */
  question: string[];
}

/**
 * The pages the grader reads for one question, the same for both answers:
 * both answers' first links and the question's best page, then second links
 * and the question's other top pages, up to `maxPages`, trimmed to
 * `maxChars`. Neither side's links can crowd out the other's.
 */
export function graderMaterial(pages: Map<string, Page>, src: MaterialSources, maxPages = MAX_PAGES, maxChars = MAX_CHARS): { pages: Page[]; kapaLinksInIndex: number; kapaLinks: number } {
  const kapaInIndex = src.kapa.filter((u) => pages.has(pageKey(u)));
  // Each side's first link, then the question's best page, then each side's
  // second link and the rest of the question's pages, then anything left.
  const order = [src.ours[0], kapaInIndex[0], src.question[0], src.ours[1], kapaInIndex[1], ...src.question.slice(1), ...src.ours.slice(2), ...kapaInIndex.slice(2)];
  return { pages: pickPages(pages, order, maxPages, maxChars), kapaLinksInIndex: new Set(kapaInIndex.map(pageKey)).size, kapaLinks: src.kapa.length };
}

/** The indexed pages for `order` (first come first served, duplicates and unknown URLs skipped), up to `maxPages`, trimmed to `maxChars`. */
export function pickPages(pages: Map<string, Page>, order: Array<string | undefined>, maxPages = MAX_PAGES, maxChars = MAX_CHARS): Page[] {
  const chosen: Page[] = [];
  const keys = new Set<string>();
  for (const url of order) {
    if (!url || chosen.length >= maxPages) continue;
    const key = pageKey(url);
    const page = pages.get(key);
    if (!page || keys.has(key)) continue;
    keys.add(key);
    chosen.push(page);
  }
  return fitPages(chosen, maxChars);
}

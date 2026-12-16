/**
 * Build a site's passage index from its docs checkout and write it to
 * .data/index-<site>.json.
 *
 * The index is a file, not a service, because at ~400 questions a week the
 * whole Sui corpus fits in memory and loads in well under a second. Building
 * it is a pure function of the checkout, so the job that deploys the assistant
 * can rebuild it from the same commit the site was built from.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { loadConfig } from "../config";
import { splitPage, type Passage } from "./chunk";
import { cleanMdx, parseFrontmatter } from "./mdx";
import { SITES, sectionRoot, type Section, type Site, type SiteId } from "../sites";

/** 2: passages carry search `context` (heading path, commands, frontmatter). */
export const INDEX_VERSION = 2;

export interface SectionSource {
  section: string;
  repo: string;
  root: string;
  /** Git commit of the checkout, when it is one. */
  commit?: string;
  pages: number;
  passages: number;
}

export interface SiteIndex {
  version: number;
  site: SiteId;
  builtAt: string;
  sources: SectionSource[];
  /** Sections whose root was missing, with the path that was tried. */
  missing: Array<{ section: string; root: string }>;
  passages: Passage[];
}

/**
 * The URL path a file is served at. Docusaurus: `foo/index.mdx`,
 * `foo/README.md` and `foo/foo.mdx` all become `/foo`, and an absolute `slug`
 * replaces the path. Fumadocs: only `foo/index.mdx` becomes `/foo`.
 */
export function routeFor(relPath: string, slug?: string, framework: "docusaurus" | "fumadocs" = "docusaurus"): string {
  const parts = relPath.replace(/\.(mdx|md)$/, "").split("/");
  const last = parts[parts.length - 1];
  // Both frameworks serve index pages at the folder; only Docusaurus also
  // treats README and a file named after its folder that way.
  const folderPage = framework === "fumadocs"
    ? last === "index"
    : /^(index|readme)$/i.test(last) || (parts.length > 1 && last === parts[parts.length - 2]);
  if (folderPage) parts.pop();
  // Fumadocs drops "(group)" folders from the URL.
  if (framework === "fumadocs") for (let i = parts.length - 1; i >= 0; i--) if (/^\(.*\)$/.test(parts[i])) parts.splice(i, 1);
  if (slug) {
    if (slug.startsWith("/")) return slug === "/" ? "" : slug.replace(/\/+$/, "");
    parts.pop();
    parts.push(slug);
  }
  const route = parts.filter(Boolean).join("/");
  return route ? `/${route}` : "";
}

function gitCommit(dir: string): string | undefined {
  try {
    return execFileSync("git", ["-C", dir, "rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

function listPages(root: string, exclude: string[]): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir).sort()) {
      // Docusaurus skips files and folders starting with "_" (partials), and so do we.
      if (entry.startsWith("_") || entry.startsWith(".") || entry === "node_modules") continue;
      const full = join(dir, entry);
      let st;
      try { st = statSync(full); } catch { continue; }
      const rel = relative(root, full);
      if (exclude.some((e) => rel === e.replace(/\/$/, "") || rel.startsWith(e))) continue;
      if (st.isDirectory()) walk(full);
      else if (/\.(md|mdx)$/.test(entry)) out.push(rel);
    }
  };
  walk(root);
  return out;
}

/**
 * Where a page is cited. A docs page: its route on the site. A GitHub page: the file on GitHub. A web page: the
 * canonical URL saved with it (index/web.ts); null when it has none.
 */
export function sourceUrl(site: Site, section: Section, rel: string, data: Record<string, string>): string | null {
  if (section.source === "web") return /^https?:\/\//.test(data.canonical ?? "") ? data.canonical : null;
  if (section.source === "github") {
    const path = [section.contentPath, rel].filter(Boolean).join("/");
    return `https://github.com/${section.repo}/blob/${section.branch ?? "main"}/${path.split("/").map(encodeURIComponent).join("/")}`;
  }
  return pageUrl(site, section, routeFor(section.dirPrefix ? `${section.dirPrefix}${rel}` : rel, data.slug, site.framework));
}

/** The page's URL: base, section route, page route, and a trailing slash where the site uses them. */
export function pageUrl(site: Site, section: Section, route: string): string {
  const path = `${section.routeBase}${route}`;
  return site.trailingSlash ? `${site.baseUrl}${path}/` : `${site.baseUrl}${path || "/"}`;
}

export function indexSection(site: Site, section: Section, root: string): { passages: Passage[]; pages: number } {
  const passages: Passage[] = [];
  let pages = 0;
  const snippetsDir = section.snippetsPath ? join(root, section.snippetsPath) : undefined;
  // Code imports resolve from the repo root, which is the content root minus
  // its path in the repo. Under an override that does not end that way, they
  // are left unresolved rather than guessed.
  const codeRoot = root.endsWith(`/${section.contentPath}`) ? root.slice(0, -section.contentPath.length - 1) : undefined;
  for (const rel of listPages(root, section.exclude ?? [])) {
    let raw: string;
    try { raw = readFileSync(join(root, rel), "utf8"); } catch { continue; }
    const { data, body } = parseFrontmatter(raw);
    if (data.draft === "true" || data.unlisted === "true") continue;
    // The framework reference: docs/sui/bcs.md is served at /references/framework/sui_sui/bcs. The prefix goes on
    // before the route is worked out, as the site's plugin writes it, so bridge/bridge.md stays sui_bridge/bridge.
    const url = sourceUrl(site, section, rel, data);
    if (!url) continue;
    const markdown = cleanMdx(body, { snippetsDir, codeRoot });
    // Frontmatter written for search (description, keywords, the questions a
    // page answers) helps find the page, but is not quotable page text. A
    // blog post's date goes with it, so an answer can say when it was written.
    const published = data.datePublished || data.date || data.publishedAt;
    const context = [published ? `Published ${published}` : "", data.description, data.keywords, data.questions, data.answer].filter(Boolean).join("\n") || undefined;
    const title = data.title || (section.source && section.source !== "docs" ? /^#\s+(.+)$/m.exec(body)?.[1]?.trim() || rel.replace(/\.mdx?$/, "") : undefined);
    const found = splitPage(markdown, { site: site.id, section: section.name, url, path: rel, title, context });
    pages += 1;
    passages.push(...found);
  }
  return { passages, pages };
}

/**
 * Index every section of a site. `roots` overrides section roots by section
 * name (the CLI's --root); otherwise the env var or the clone in dataDir is used.
 */
export function buildSiteIndex(siteId: SiteId, roots: Record<string, string> = {}, dataDir = loadConfig().dataDir, env = process.env): SiteIndex {
  const site = SITES[siteId];
  const index: SiteIndex = { version: INDEX_VERSION, site: siteId, builtAt: new Date().toISOString(), sources: [], missing: [], passages: [] };
  for (const section of site.sections) {
    const root = roots[section.name] ?? sectionRoot(section, dataDir, env);
    if (!existsSync(root) || !statSync(root).isDirectory()) {
      index.missing.push({ section: section.name, root });
      continue;
    }
    const { passages, pages } = indexSection(site, section, root);
    index.sources.push({ section: section.name, repo: section.repo, root, commit: section.web ? undefined : gitCommit(root), pages, passages: passages.length });
    index.passages.push(...passages);
  }
  return index;
}

export function indexPath(dataDir: string, site: SiteId): string {
  return join(dataDir, `index-${site}.json`);
}

export function writeSiteIndex(dataDir: string, index: SiteIndex): string {
  mkdirSync(dataDir, { recursive: true });
  const path = indexPath(dataDir, index.site);
  writeFileSync(path, JSON.stringify(index));
  return path;
}

export function readSiteIndex(dataDir: string, site: SiteId): SiteIndex | null {
  const path = indexPath(dataDir, site);
  if (!existsSync(path)) return null;
  const index = JSON.parse(readFileSync(path, "utf8")) as SiteIndex;
  if (index.version !== INDEX_VERSION) throw new Error(`${path} is index version ${index.version}; rebuild it with npm run build-index`);
  return index;
}

/**
 * The docs assistant as an MCP server, for coding agents (Claude Code,
 * Cursor, and any other MCP client). Four tools:
 *
 *   search_docs {site, query, k?}        retrieval only, no model call: the top
 *                                        passages with title, heading path, URL and text.
 *                                        Cheap; the one agents should reach for first.
 *   ask_docs    {site, question, page?}  the full answer pipeline (checked quotes,
 *                                        citations, uncertain flag, note). Same spend
 *                                        meter, question rate limit and question log
 *                                        as /answer, logged with channel "mcp".
 *   get_document {url}                   a whole indexed page by its URL, as Markdown. No model call.
 *   list_sites  {}                       which docs sites there are and which are indexed.
 *
 * A site's own endpoint (`POST /mcp/sui`) fixes the site, so `site` may be left
 * out, and adds Kapa's two tool names for that site
 * (search_sui_knowledge_sources {query}, get_sui_knowledge_documents {urls}):
 * a config or skill written for Kapa's server (sui.mcp.kapa.ai) keeps working
 * when only the URL changes.
 *
 * Two transports: stdio (`npm run mcp`, scripts/mcp.ts) and Streamable HTTP at
 * `POST /mcp` on the HTTP server (src/server.ts), stateless with JSON
 * responses: each request gets its own McpServer, so nothing is held between
 * requests.
 *
 * Nothing here returns keys, the question log, other callers' questions or
 * the spend file: tool results carry docs text and this call's answer only.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { answer } from "./answer";
import type { Passage } from "./index/chunk";
import { diversify } from "./index/retrieve";
import { WEAK_BM25_SCORE } from "./translate";
import type { RateLimiter } from "./limits";
import { toRecord } from "./log";
import { answerDepsFor, publicResult, type ServerDeps } from "./server";
import { SITES, type SiteId } from "./sites";

export const MCP_LIMITS = {
  /** search_docs results: default and most. */
  defaultK: 5,
  maxK: 10,
  maxQuery: 1000,
  maxQuestion: 2000,
  maxPage: 2000,
  /** A passage's text in a search result. Index passages are at most 1,800 characters already. */
  maxPassageChars: 2000,
  /** get_document: a page's text, and how many pages one call returns. */
  maxDocumentChars: 60_000,
  maxDocuments: 5,
} as const;

export interface McpDeps extends ServerDeps {
  /** Limits search_docs per caller. */
  searchLimiter: RateLimiter;
}

/** Who is calling: the rate-limit key (an IP, or "stdio") and the sites they may ask about. */
export interface McpCaller {
  key: string;
  /** The site a site endpoint (`/mcp/<site>`) is for: `site` defaults to it, and no other is allowed. */
  site?: SiteId;
  sites: "any" | SiteId[];
}

const SITE_IDS = Object.keys(SITES) as [SiteId, ...SiteId[]];

function text(t: string, structured?: Record<string, unknown>): CallToolResult {
  return { content: [{ type: "text", text: t }], ...(structured ? { structuredContent: structured } : {}) };
}

function toolError(message: string): CallToolResult {
  return { content: [{ type: "text", text: message }], isError: true };
}

/**
 * A passage's heading path: the page title, the parent headings, the heading.
 * The index keeps parent headings as the first line of `context`, before the
 * page's frontmatter lines, which every passage of the page shares. So the
 * first line is the parents exactly when it is not part of that shared tail.
 */
export function headingPathOf(p: Passage, pageContext: string | undefined): string[] {
  const lines = p.context?.split("\n") ?? [];
  const shared = pageContext?.split("\n") ?? [];
  const parents = lines.length > shared.length ? lines[0].split(" > ").filter(Boolean) : [];
  return [p.title, ...parents, p.heading].filter(Boolean);
}

/** The context lines every passage of a page shares (its frontmatter), by page path. */
function sharedTail(contexts: Array<string | undefined>): string | undefined {
  let tail: string[] | null = null;
  for (const c of contexts) {
    const lines = c?.split("\n") ?? [];
    if (tail === null) { tail = lines; continue; }
    let n = 0;
    while (n < tail.length && n < lines.length && tail[tail.length - 1 - n] === lines[lines.length - 1 - n]) n++;
    tail = tail.slice(tail.length - n);
  }
  return tail?.length ? tail.join("\n") : undefined;
}

export interface SearchResult {
  title: string;
  heading_path: string[];
  url: string;
  text: string;
}

export async function searchDocs(deps: McpDeps, site: SiteId, query: string, k: number): Promise<SearchResult[]> {
  const retriever = deps.retrievers[site]!;
  // Ask for more than k, then keep at most two passages a page, as answer() does.
  let hits = diversify(await retriever.search(query, k * 3), k);
  // Blog posts, the course and READMEs, as Kapa's server searches them too: after the docs, at most a third of k.
  const extra = deps.supplementary?.[site];
  if (extra) {
    const room = Math.max(1, Math.floor(k / 3));
    const more = diversify(await extra.search(query, room * 2), room).filter((h) => h.score >= (deps.weakScore ?? WEAK_BM25_SCORE));
    hits = [...hits.slice(0, k - more.length), ...more];
  }
  const byPage = new Map<string, Array<string | undefined>>();
  const all = deps.lexical?.[site]?.passages;
  const paths = new Set(hits.map((h) => h.passage.path));
  if (all) for (const p of all) if (paths.has(p.path)) byPage.set(p.path, [...(byPage.get(p.path) ?? []), p.context]);
  return hits.map(({ passage: p }) => ({
    title: p.title,
    heading_path: headingPathOf(p, sharedTail(byPage.get(p.path) ?? [p.context])),
    url: p.url,
    text: p.text.length > MCP_LIMITS.maxPassageChars ? `${p.text.slice(0, MCP_LIMITS.maxPassageChars)}…` : p.text,
  }));
}

/** A page URL as the index stores it: no fragment, query or trailing slash. */
export function pageKey(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return `${u.origin}${u.pathname.replace(/\/+$/, "")}`.toLowerCase();
  } catch {
    return null;
  }
}

export interface DocumentResult {
  title: string;
  url: string;
  site: SiteId;
  text: string;
  truncated: boolean;
}

/** A whole indexed page, its sections in order, from the sites given; null when no indexed page has that URL. */
export function getDocument(deps: McpDeps, sites: SiteId[], url: string): DocumentResult | null {
  const key = pageKey(url);
  if (!key) return null;
  for (const site of sites) {
    // The docs' passages, then the supplementary sources' (a blog post from search results can be fetched whole too).
    const all = [...(deps.lexical?.[site]?.passages ?? []), ...((deps.supplementary?.[site] as { passages?: Passage[] } | undefined)?.passages ?? [])];
    const passages = all.filter((p) => pageKey(p.url) === key);
    if (!passages?.length) continue;
    const parts = [`# ${passages[0].title}`];
    let heading = "";
    for (const p of passages) {
      // A long section is split into several passages under one heading: the heading is written once.
      if (p.heading && p.heading !== heading) parts.push(`## ${p.heading}`);
      heading = p.heading;
      parts.push(p.text);
    }
    const full = parts.join("\n\n");
    const truncated = full.length > MCP_LIMITS.maxDocumentChars;
    return { title: passages[0].title, url: passages[0].url.split("#")[0], site, text: truncated ? `${full.slice(0, MCP_LIMITS.maxDocumentChars)}…` : full, truncated };
  }
  return null;
}

function siteCheck(deps: McpDeps, caller: McpCaller, site: SiteId): string | null {
  if (caller.site && site !== caller.site) return `This endpoint is for the ${SITES[caller.site].label} docs only; use /mcp for the others.`;
  if (caller.sites !== "any" && !caller.sites.includes(site)) return `This caller may only use ${caller.sites.map((s) => SITES[s].label).join(", ")}.`;
  if (!deps.retrievers[site]) return `The ${SITES[site].label} docs are not indexed on this server. Call list_sites to see which are.`;
  return null;
}

export function buildMcpServer(deps: McpDeps, caller: McpCaller): McpServer {
  const server = new McpServer(
    { name: "sui-docs-assistant", version: "0.1.0" },
    {
      instructions:
        "Search and ask the Sui, Walrus, Move Book, Hashi and Sui TypeScript SDK documentation. " +
        "Prefer search_docs (free, returns docs passages with URLs) and read the passages yourself; " +
        "use ask_docs only when you need a written answer with checked citations. Cite the URLs you use.",
    },
  );
  const fixed = caller.site;
  const siteEnum = z.enum(SITE_IDS).describe(SITE_IDS.map((s) => `${s}: ${SITES[s].label}`).join("; "));
  // On a site endpoint `site` may be left out; it is that site.
  const siteArg = fixed ? siteEnum.optional().describe(`Defaults to ${fixed} (${SITES[fixed].label}), the only site on this endpoint`) : siteEnum;
  const allowed = (): SiteId[] => (fixed ? [fixed] : SITE_IDS.filter((s) => caller.sites === "any" || caller.sites.includes(s)));

  server.registerTool(
    "list_sites",
    {
      title: "List docs sites",
      description: "The docs sites this server can search, with their ids, names, base URLs and whether each is indexed here.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async () => {
      const sites = SITE_IDS.map((id) => ({
        id,
        label: SITES[id].label,
        url: SITES[id].baseUrl,
        indexed: !!deps.retrievers[id],
        ...(caller.sites !== "any" ? { allowed: caller.sites.includes(id) } : {}),
      }));
      return text(JSON.stringify({ sites }, null, 2), { sites });
    },
  );

  const runSearch = async (site: SiteId, query: string, k: number): Promise<CallToolResult> => {
    const bad = siteCheck(deps, caller, site);
    if (bad) return toolError(bad);
    const rate = deps.searchLimiter.take(caller.key);
    if (!rate.ok) return toolError(`Too many searches; try again in ${rate.retryAfterSec} seconds.`);
    try {
      const results = await searchDocs(deps, site, query, k);
      if (!results.length) return text(`No passages in the ${SITES[site].label} docs matched "${query}". Try other words, or another site.`, { site, query, results });
      const body = results.map((r, i) => `[${i + 1}] ${r.heading_path.join(" > ")}\n${r.url}\n\n${r.text}`).join("\n\n---\n\n");
      return text(body, { site, query, results });
    } catch (err) {
      console.error("[assistant] mcp search_docs failed:", err);
      return toolError("The search failed; try again.");
    }
  };

  const runGet = (urls: string[]): CallToolResult => {
    const rate = deps.searchLimiter.take(caller.key);
    if (!rate.ok) return toolError(`Too many requests; try again in ${rate.retryAfterSec} seconds.`);
    const sites = allowed().filter((s) => deps.retrievers[s]);
    const documents: DocumentResult[] = [];
    const missing: string[] = [];
    for (const u of urls) {
      const d = getDocument(deps, sites, u);
      if (d) documents.push(d);
      else missing.push(u);
    }
    if (!documents.length) return toolError(`No indexed page has ${urls.length === 1 ? "that URL" : "those URLs"}. Use a URL from search results.`);
    const body = documents.map((d) => `${d.url}\n\n${d.text}`).join("\n\n---\n\n");
    const note = missing.length ? `\n\n(Not indexed here: ${missing.join(", ")})` : "";
    return text(`${body}${note}`, { documents, missing });
  };

  server.registerTool(
    "search_docs",
    {
      title: "Search the docs",
      description:
        "Search one docs site and return the best-matching sections (title, heading path, URL, text), best first. " +
        "Retrieval only: no model call, so it is fast and free. Use this first; quote and cite the URLs.",
      inputSchema: {
        site: siteArg,
        query: z.string().trim().min(1).max(MCP_LIMITS.maxQuery).describe("What to look for: a question, an API name, an error message"),
        k: z.number().int().min(1).max(MCP_LIMITS.maxK).optional().describe(`How many passages (default ${MCP_LIMITS.defaultK}, at most ${MCP_LIMITS.maxK})`),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ site: given, query, k }) => runSearch((given ?? fixed)!, query, k ?? MCP_LIMITS.defaultK),
  );

  server.registerTool(
    "ask_docs",
    {
      title: "Ask the docs",
      description:
        "Ask a question about one docs site and get a written answer in which every point cites a docs section with a quote checked against it. " +
        "Uses a model call, so it is slower and rate limited; prefer search_docs when passages are enough. " +
        "The result says when the answer is uncertain or only partly covered.",
      inputSchema: {
        site: siteArg,
        question: z.string().trim().min(1).max(MCP_LIMITS.maxQuestion).describe("The question, in any language"),
        page: z.url({ protocol: /^https?$/ }).max(MCP_LIMITS.maxPage).optional().describe("A docs page URL the question is about; its sections are searched too"),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ site: given, question, page }) => {
      const site = (given ?? fixed)!;
      const bad = siteCheck(deps, caller, site);
      if (bad) return toolError(bad);
      const rate = deps.limiter.take(caller.key);
      if (!rate.ok) return toolError(`Too many questions; try again in ${rate.retryAfterSec} seconds. search_docs is not limited by this.`);
      const admitted = deps.gate?.enter(caller.key);
      if (admitted && !admitted.ok) return toolError(`${admitted.reason[0].toUpperCase()}${admitted.reason.slice(1)} (in ${admitted.retryAfterSec} seconds). search_docs is not limited by this.`);
      try {
        const result = await answer({ question, site, page }, answerDepsFor(deps, site));
        await deps.log.append(toRecord({ site, channel: "mcp", question, page, result }));
        const pub = publicResult(result);
        const sources = pub.citations.map((c, i) => `[${i + 1}] ${c.title}: ${c.url}`).join("\n");
        const flag = pub.uncertain ? "\n\n(Uncertain: check the cited sections before relying on this.)" : "";
        return text(`${pub.answer}${sources ? `\n\nSources:\n${sources}` : ""}${flag}`, pub);
      } catch (err) {
        console.error("[assistant] mcp ask_docs failed:", err);
        return toolError("The assistant could not answer; try again, or use search_docs.");
      } finally {
        if (admitted?.ok) admitted.release();
      }
    },
  );

  const url = z.url({ protocol: /^https?$/ }).max(MCP_LIMITS.maxPage);
  server.registerTool(
    "get_document",
    {
      title: "Get a docs page",
      description:
        "The whole text of an indexed docs page, by its URL (from search_docs results or a link), as Markdown. " +
        "No model call. Use it when a passage is not enough and you need the rest of the page.",
      inputSchema: { url: url.describe("The page's URL; a #fragment or trailing slash is ignored") },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ url: u }) => runGet([u]),
  );

  if (fixed) {
    // Kapa's names and inputs for this site's server, so an agent set up for Kapa only changes the URL.
    const slug = fixed.replace(/-/g, "_");
    server.registerTool(
      `search_${slug}_knowledge_sources`,
      {
        title: `Search the ${SITES[fixed].label} docs`,
        description: `Search the ${SITES[fixed].label} documentation and return the most relevant sections, best first, each with its source URL and Markdown text. The same as search_docs on this site.`,
        inputSchema: { query: z.string().trim().min(1).max(MCP_LIMITS.maxQuery).describe("A natural-language query") },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ query }) => runSearch(fixed, query, MCP_LIMITS.defaultK),
    );
    server.registerTool(
      `get_${slug}_knowledge_documents`,
      {
        title: `Get ${SITES[fixed].label} docs pages`,
        description: `Fetch whole ${SITES[fixed].label} docs pages by exact URL, such as source URLs from search results. The same as get_document, for up to ${MCP_LIMITS.maxDocuments} URLs.`,
        inputSchema: { urls: z.array(url).min(1).max(MCP_LIMITS.maxDocuments).describe("Page URLs") },
        annotations: { readOnlyHint: true, openWorldHint: false },
      },
      async ({ urls }) => runGet(urls),
    );
  }

  return server;
}

/** One stateless Streamable HTTP request: a fresh server and transport, closed when the response is. */
export async function handleMcpRequest(deps: McpDeps, caller: McpCaller, req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
  const server = buildMcpServer(deps, caller);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => {
    void transport.close();
    void server.close();
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}

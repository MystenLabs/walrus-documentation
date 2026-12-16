/**
 * A minimal HTTP front for answer(), on node:http with no framework.
 *
 *   POST /answer         {question, site, history?, page?, channel?, thread_id?, user_id?} -> JSON result
 *   POST /answer/stream  same body -> text/event-stream: `claim` events as each
 *                        checked claim arrives, then one `done` event with the result
 *   POST /feedback       {id, rating: "up" | "down", comment?}
 *   GET  /health         which sites are indexed, and this month's token count
 *   GET  /widget.js      the chat widget a docs site embeds with one script tag
 *   GET  /demo?site=sui  a plain page with the widget on it, for local testing
 *   POST /mcp            MCP over Streamable HTTP (stateless, JSON responses): the
 *                        search_docs, ask_docs, get_document and list_sites tools (src/mcp.ts)
 *   POST /mcp/<site>     the same for one site, with Kapa's tool names for it as well
 *
 * Browser origins are checked per site (src/cors.ts). Every answer is logged
 * to the question log. Nothing is deployed yet.
 */
import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { answer, missingNote, type AnswerDeps, type AnswerEvent, type AnswerResult } from "./answer";
import { handleMcpRequest, type McpDeps } from "./mcp";
import { fallbackRetrievers, isSupplementary } from "./context";
import { corsHeaders, corsPolicy, type OriginGrant } from "./cors";
import { buildWidgetBundle, demoPage } from "./widget";
import { loadConfig, type Config } from "./config";
import { readSiteIndex } from "./index/build";
import { Bm25Retriever, HybridRetriever, type Retriever } from "./index/retrieve";
import { VectorRetriever } from "./index/vector";
import type { Passage } from "./index/chunk";
import { embedderFromEnv, type Embedder } from "./embed/embedder";
import { loadEmbeddings, updateEmbeddings } from "./embed/store";
import { RateLimiter, SpendMeter, callerKey, Gate } from "./limits";
import { QuestionLog, toRecord, type Channel } from "./log";
import { AnthropicModel, StubModel, type ModelClient } from "./model";
import type { Turn } from "./prompt";
import { isSiteId, SITES, type SiteId } from "./sites";

const MAX_BODY = 32 * 1024;
const MAX_FEEDBACK_BODY = 4 * 1024;
const MAX_QUESTION = 2000;
const MAX_COMMENT = 1000;
/** Per history turn. answer() trims further (to 2,000 characters, the last six turns). */
const MAX_TURN_CHARS = 4000;

export interface ServerDeps {
  config: Config;
  retrievers: Partial<Record<SiteId, Retriever>>;
  model: ModelClient;
  meter: SpendMeter;
  limiter: RateLimiter;
  log: QuestionLog;
  translator?: ModelClient;
  lexical?: Partial<Record<SiteId, Bm25Retriever>>;
  /** Overrides the weak-retrieval threshold (tests). */
  weakScore?: number;
  /** Other sites' pages searched when a site's retrieval is weak (src/sites.ts `fallback`). */
  fallbacks?: Partial<Record<SiteId, Retriever>>;
  supplementary?: Partial<Record<SiteId, Retriever>>;
  /** Admission for model calls (src/limits.ts); built from the config when absent. */
  gate?: Gate;
  /** Limits MCP search_docs calls per caller; defaults to 60 a minute and 2,000 a day. */
  searchLimiter?: RateLimiter;
}

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly headers: Record<string, string> = {}) {
    super(message);
  }
}

function clientIp(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const fwd = req.headers["x-forwarded-for"];
    const first = (Array.isArray(fwd) ? fwd[0] : fwd)?.split(",")[0]?.trim();
    if (first) return first;
  }
  return req.socket.remoteAddress ?? "unknown";
}

async function readJson(req: IncomingMessage, max = MAX_BODY): Promise<Record<string, unknown>> {
  if (Number(req.headers["content-length"] ?? 0) > max) throw new HttpError(413, "request body too large");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > max) throw new HttpError(413, "request body too large");
    chunks.push(chunk as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new HttpError(400, "body must be a JSON object");
  }
}

interface ParsedAsk {
  question: string;
  site: SiteId;
  history: Turn[];
  page?: string;
  channel: Channel;
  threadId?: string;
  userId?: string;
  /** A pilot cohort the widget was embedded with (data-cohort), logged as the custom tag "cohort:<name>". */
  cohort?: string;
  /** The widget's mode switch: fast or thorough. */
  mode?: "fast" | "thorough";
}

/** Lowercase letters, digits and hyphens: a cohort name is a label, never free text. */
export const COHORT = /^[a-z0-9-]{1,40}$/;

function str(v: unknown, max: number): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
}

export function parseAsk(body: Record<string, unknown>, retrievers: ServerDeps["retrievers"]): ParsedAsk {
  const question = typeof body.question === "string" ? body.question.trim() : "";
  if (!question) throw new HttpError(400, "question is required");
  if (question.length > MAX_QUESTION) throw new HttpError(400, `question is longer than ${MAX_QUESTION} characters`);
  if (!isSiteId(body.site)) throw new HttpError(400, `site must be one of ${Object.keys(SITES).join(", ")}`);
  if (!retrievers[body.site]) throw new HttpError(503, `the ${SITES[body.site].label} docs are not indexed on this server`);
  const history: Turn[] = [];
  if (body.history !== undefined) {
    if (!Array.isArray(body.history)) throw new HttpError(400, "history must be an array of {role, content}");
    for (const t of body.history.slice(-12)) {
      const turn = t as Partial<Turn>;
      if ((turn.role !== "user" && turn.role !== "assistant") || typeof turn.content !== "string") {
        throw new HttpError(400, "history items must be {role: \"user\" | \"assistant\", content: string}");
      }
      history.push({ role: turn.role, content: turn.content.slice(0, MAX_TURN_CHARS) });
    }
  }
  // The replay channel is the replay script's; a caller cannot claim it.
  const channel: Channel = body.channel === "mcp" ? "mcp" : "chat";
  return { question, site: body.site, history, page: str(body.page, 2000), channel, threadId: str(body.thread_id, 200), userId: str(body.user_id, 200), cohort: typeof body.cohort === "string" && COHORT.test(body.cohort) ? body.cohort : undefined, mode: body.mode === "thorough" ? "thorough" : undefined };
}

function send(res: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...headers });
  res.end(JSON.stringify(body));
}

/** `note` is the "couldn't find a direct answer" paragraph when the answer has one, for the widget to set apart. */
export function publicResult(r: AnswerResult) {
  return { id: r.id, answer: r.answer, citations: r.citations, uncertain: r.uncertain, reasons: r.reasons, kind: r.kind, note: missingNote(r.answer) };
}

/** What answer() needs for one site, from the server's dependencies. Shared with the MCP tools. */
export function answerDepsFor(deps: ServerDeps, site: SiteId): AnswerDeps {
  return {
    retriever: deps.retrievers[site]!,
    model: deps.model,
    topK: deps.config.topK,
    maxOutputTokens: deps.config.maxOutputTokens,
    maxDroppedShare: deps.config.maxDroppedShare,
    meter: deps.meter,
    translator: deps.translator,
    lexical: deps.lexical?.[site],
    weakScore: deps.weakScore,
    fallback: deps.fallbacks?.[site],
    supplementary: deps.supplementary?.[site],
  };
}

/** The MCP path's site: "" for /mcp, the site for /mcp/<site>, null for an unknown site, undefined for any other path. */
export function mcpSiteOf(pathname: string): SiteId | "" | null | undefined {
  const m = /^\/mcp(?:\/([a-z-]+))?\/?$/.exec(pathname);
  if (!m) return undefined;
  if (!m[1]) return "";
  return m[1] in SITES ? (m[1] as SiteId) : null;
}

export function buildServer(deps: ServerDeps): Server {
  const { config } = deps;
  const feedbackLimiter = new RateLimiter(30, 500);
  // MCP protocol messages (initialize, tools/list) and search_docs cost no model call, so they have their own, looser limits; ask_docs takes from the question limiter like /answer.
  const mcpLimiter = new RateLimiter(120, 5000);
  const gate = deps.gate ?? new Gate({ inFlight: config.maxInFlight, perCaller: config.maxInFlightPerCaller, globalPerMinute: config.globalPerMinute, globalPerDay: config.globalPerDay });
  const mcp: McpDeps = { ...deps, gate, searchLimiter: deps.searchLimiter ?? new RateLimiter(60, 2000) };
  const policy = corsPolicy(config);
  let widget: string | undefined;
  let widgetTag: string | undefined;

  const handle = async (req: IncomingMessage, res: ServerResponse, cors: Record<string, string>, grant: OriginGrant | null): Promise<void> => {
    const origin = req.headers.origin;
    const url = new URL(req.url ?? "/", "http://localhost");
    if (req.method === "OPTIONS") {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/widget.js") {
      widget ??= buildWidgetBundle(undefined, { recaptchaSiteKey: config.recaptchaSiteKey });
      // Revalidated on every load (an unchanged bundle is a 304), so a new release reaches readers at once:
      // with max-age=300 a reader kept the old panel after a release (10 December 2026).
      widgetTag ??= `"${createHash("sha256").update(widget).digest("base64url").slice(0, 16)}"`;
      if (req.headers["if-none-match"] === widgetTag) {
        res.writeHead(304, { etag: widgetTag, "cache-control": "no-cache" });
        res.end();
        return;
      }
      res.writeHead(200, {
        "content-type": "text/javascript; charset=utf-8",
        "cache-control": "no-cache",
        etag: widgetTag,
        "x-content-type-options": "nosniff",
        // Sites that set Cross-Origin-Embedder-Policy can still load it.
        "cross-origin-resource-policy": "cross-origin",
      });
      res.end(widget);
      return;
    }
    if ((req.method === "GET" || req.method === "HEAD") && url.pathname === "/demo") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      res.end(demoPage(url.searchParams.get("site"), url.searchParams.get("theme"), url.searchParams.get("pilot") === "1"));
      return;
    }
    if (req.method === "GET" && url.pathname === "/health") {
      const spend = deps.meter.current;
      send(res, 200, {
        ok: true,
        model: deps.model.model,
        sites: Object.fromEntries((Object.keys(SITES) as SiteId[]).map((s) => [s, !!deps.retrievers[s]])),
        month: spend.month,
        tokens_this_month: deps.meter.totalTokens(spend),
        over_cap: deps.meter.check().over,
      }, cors);
      return;
    }
    const mcpSite = mcpSiteOf(url.pathname);
    if (mcpSite !== undefined && req.method !== "POST") {
      // Stateless Streamable HTTP: no server-to-client stream (GET) and no sessions to end (DELETE).
      send(res, 405, { jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: this MCP endpoint takes POST only" }, id: null }, { ...cors, allow: "POST" });
      return;
    }
    if (req.method !== "POST") throw new HttpError(404, "not found");
    // A browser on an origin that is not allowed gets nothing, and costs nothing.
    if (origin && !grant) throw new HttpError(403, "this origin is not allowed to use the docs assistant");

    // Limits are per caller: an IPv4 address, or an IPv6 /64 (src/limits.ts, callerKey).
    const ip = callerKey(clientIp(req, config.trustProxy));
    if (mcpSite !== undefined) {
      if (mcpSite === null) throw new HttpError(404, `no such docs site; the site endpoints are ${(Object.keys(SITES) as SiteId[]).map((s) => `/mcp/${s}`).join(", ")}`);
      const rate = mcpLimiter.take(ip);
      if (!rate.ok) throw new HttpError(429, "too many requests; try again shortly", { "retry-after": String(rate.retryAfterSec) });
      const body = await readJson(req);
      for (const [k, v] of Object.entries(cors)) res.setHeader(k, v);
      await handleMcpRequest(mcp, { key: ip, sites: grant ?? "any", ...(mcpSite ? { site: mcpSite } : {}) }, req, res, body);
      return;
    }
    // Feedback costs nothing, so it has its own, looser limit and does not use up a reader's questions.
    const rate = (url.pathname === "/feedback" ? feedbackLimiter : deps.limiter).take(ip);
    if (!rate.ok) throw new HttpError(429, "too many requests; try again shortly", { "retry-after": String(rate.retryAfterSec) });

    if (url.pathname === "/feedback") {
      const body = await readJson(req, MAX_FEEDBACK_BODY);
      const id = str(body.id, 100);
      if (!id || (body.rating !== "up" && body.rating !== "down")) throw new HttpError(400, "feedback needs {id, rating: \"up\" | \"down\", comment?}");
      if (body.comment !== undefined && typeof body.comment !== "string") throw new HttpError(400, "comment must be a string");
      if (typeof body.comment === "string" && body.comment.length > MAX_COMMENT) throw new HttpError(400, `comment is longer than ${MAX_COMMENT} characters`);
      const ok = await deps.log.setFeedback(id, body.rating, { comment: str(body.comment, MAX_COMMENT) });
      if (!ok) throw new HttpError(404, "no answer with that id");
      send(res, 200, { ok: true }, cors);
      return;
    }

    if (url.pathname !== "/answer" && url.pathname !== "/answer/stream") throw new HttpError(404, "not found");
    const ask = parseAsk(await readJson(req), deps.retrievers);
    if (grant && grant !== "any" && !grant.includes(ask.site)) throw new HttpError(403, `this origin may only ask about ${grant.map((s) => SITES[s].label).join(", ")}`);
    const answerDeps = answerDepsFor(deps, ask.site);
    const respond = async (): Promise<void> => {
      const record = (result: AnswerResult) =>
        deps.log.append(toRecord({ site: ask.site, channel: ask.channel, question: ask.question, page: ask.page, threadId: ask.threadId, userId: ask.userId, tags: ask.cohort ? [`cohort:${ask.cohort}`] : undefined, result }));

      if (url.pathname === "/answer") {
        const result = await answer({ question: ask.question, site: ask.site, history: ask.history, page: ask.page, mode: ask.mode }, answerDeps);
        await record(result);
        send(res, 200, publicResult(result), cors);
        return;
      }

      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache", connection: "keep-alive", ...cors });
      const write = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      try {
        const result = await answer({ question: ask.question, site: ask.site, history: ask.history, page: ask.page, mode: ask.mode }, answerDeps, (e: AnswerEvent) => {
          if (e.type === "claim") write("claim", { n: e.n, text: e.text, citation: e.citation });
          // The first attempt missed the core ask and a better search is being tried: the client clears what it showed.
          if (e.type === "retry") write("retry", {});
        });
        await record(result);
        write("done", publicResult(result));
      } catch (err) {
        console.error("[assistant] stream failed:", err);
        write("error", { error: "the assistant could not answer; try again" });
      }
      res.end();
    };
    // In flight at once and asked by everyone together: refused at once when full, never queued.
    const admitted = gate.enter(ip);
    if (!admitted.ok) throw new HttpError(admitted.status, admitted.reason, { "retry-after": String(admitted.retryAfterSec) });
    try {
      await respond();
    } finally {
      admitted.release();
    }
  };

  const server = createServer((req, res) => {
    // CORS headers go on every response from an allowed origin, errors
    // included, so the widget can read a 429's message and Retry-After.
    const origin = req.headers.origin;
    const grant = origin ? policy.grant(origin, req.headers.host) : null;
    const cors = origin && grant ? corsHeaders(origin) : {};
    handle(req, res, cors, grant).catch((err: unknown) => {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpError) {
        send(res, err.status, { error: err.message }, { ...cors, ...err.headers });
        return;
      }
      console.error("[assistant] request failed:", err);
      send(res, 500, { error: "the assistant could not answer; try again" }, cors);
    });
  });
  // A slow client cannot hold a connection open for long before sending its request.
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  return server;
}

export interface LoadedRetrievers {
  retrievers: Partial<Record<SiteId, Retriever>>;
  missing: SiteId[];
  /** Per site: "hybrid (...)" or "bm25 (why)". Logged at startup and kept in replay reports. */
  modes: Partial<Record<SiteId, string>>;
  /** The vector halves, so callers can read how many query-embedding tokens were spent. */
  vectors: VectorRetriever[];
  /** Index passages by id, per site. */
  passages: Partial<Record<SiteId, Map<string, Passage>>>;
  /** The BM25 half of each site's retriever, for judging weak retrieval. */
  lexical: Partial<Record<SiteId, Bm25Retriever>>;
  /** Per site, other sites' pages to search when its retrieval is weak (src/sites.ts `fallback`). */
  fallbacks: Partial<Record<SiteId, Retriever>>;
  /** Per site, its supplementary sources (blogs, course, READMEs), searched apart from the docs (context.ts SUPPLEMENTARY_MAX). */
  supplementary: Partial<Record<SiteId, Retriever>>;
}

/**
 * Retrievers for every site with an index file. With an embedder and stored
 * embeddings for it, a site gets BM25 and vector search fused by reciprocal
 * rank; otherwise BM25 alone, and `modes` says why. A free embedder (the stub)
 * embeds on the fly when nothing is stored, so tests and dry runs need no setup.
 */
export async function loadRetrievers(dataDir: string, embedder: Embedder | null = null, noEmbedderReason = "no embedder"): Promise<LoadedRetrievers> {
  const out: LoadedRetrievers = { retrievers: {}, missing: [], modes: {}, vectors: [], passages: {}, lexical: {}, fallbacks: {}, supplementary: {} };
  for (const site of Object.keys(SITES) as SiteId[]) {
    const index = readSiteIndex(dataDir, site);
    if (!index?.passages.length) {
      out.missing.push(site);
      continue;
    }
    out.passages[site] = new Map(index.passages.map((p) => [p.id, p]));
    // The docs are searched as before; the supplementary sources in their own index.
    const extra = index.passages.filter(isSupplementary);
    if (extra.length) out.supplementary[site] = new Bm25Retriever(extra);
    const docs = extra.length ? index.passages.filter((p) => !isSupplementary(p)) : index.passages;
    const bm25 = new Bm25Retriever(docs);
    out.lexical[site] = bm25;
    if (!embedder) {
      out.retrievers[site] = bm25;
      out.modes[site] = `bm25 only (${noEmbedderReason})`;
      continue;
    }
    let set = loadEmbeddings(dataDir, site, embedder.id);
    if (!set && !embedder.paid) set = (await updateEmbeddings(docs, embedder, null)).set;
    if (!set) {
      out.retrievers[site] = bm25;
      out.modes[site] = `bm25 only (no ${embedder.id} embeddings for ${site}; run npm run embed)`;
      continue;
    }
    const vector = new VectorRetriever(docs, set, embedder);
    out.vectors.push(vector);
    const gap = docs.length - vector.size;
    out.retrievers[site] = new HybridRetriever([bm25, vector]);
    out.modes[site] = `hybrid bm25 + ${embedder.id}${gap ? ` (${gap} passages not embedded yet; run npm run embed)` : ""}`;
  }
  out.fallbacks = fallbackRetrievers(out.lexical);
  return out;
}

/**
 * Everything the HTTP server and the stdio MCP server need, from the
 * environment: indexes, model, translator, spend meter, limits and log.
 * Progress goes to stderr, so a stdio MCP server's stdout stays protocol only.
 */
export async function loadServerDeps(config: Config = loadConfig()): Promise<ServerDeps> {
  const { embedder, reason } = embedderFromEnv();
  const { retrievers, missing, modes, lexical, fallbacks, supplementary } = await loadRetrievers(config.dataDir, embedder, reason);
  if (!Object.keys(retrievers).length) throw new Error(`no indexes in ${config.dataDir}; run npm run build-index first`);
  if (missing.length) console.error(`[assistant] not indexed, will answer 503: ${missing.join(", ")}`);
  for (const [site, mode] of Object.entries(modes)) console.error(`[assistant] ${site}: ${mode}`);
  // ASSISTANT_STUB=1 runs the whole server with no model calls, for widget work and smoke tests.
  const model: ModelClient = process.env.ASSISTANT_STUB === "1"
    ? new StubModel()
    : new AnthropicModel({ model: config.model, effort: config.answerEffort, fallbacks: config.fallbacks });
  // Haiku 4.5 takes neither `effort` nor the fallbacks beta, so neither is sent.
  const translator: ModelClient | undefined = !config.translate
    ? undefined
    : process.env.ASSISTANT_STUB === "1"
      ? new StubModel()
      : new AnthropicModel({ model: config.translateModel, fallbacks: false });
  console.error(`[assistant] query translation and rewriting: ${translator ? translator.model : "off"}`);
  return {
    translator,
    lexical,
    fallbacks,
    supplementary,
    config,
    retrievers,
    model,
    meter: SpendMeter.fromConfig(config, join(config.dataDir, "spend.json")),
    limiter: new RateLimiter(config.ratePerMinute, config.ratePerDay),
    log: new QuestionLog(join(config.dataDir, "questions.jsonl")),
  };
}

/** Runs `npm run build-index` (fresh clones, then the indexes) in a child process: resolves whether it succeeded. */
function buildIndexes(): Promise<boolean> {
  const script = join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "build-index.ts");
  return new Promise((resolve) => {
    // Under tsx, execArgv carries its loader, so the child runs TypeScript as this process does.
    const child = spawn(process.execPath, [...process.execArgv, script], { stdio: ["ignore", "inherit", "inherit"] });
    child.on("error", () => resolve(false));
    child.on("exit", (code) => resolve(code === 0));
  });
}

/**
 * Rebuild the indexes from the docs repos' heads and swap them in, in place: the
 * server, the MCP endpoint and answer() read deps.retrievers, deps.lexical and
 * deps.fallbacks on every request, so the next request uses the new ones. A failed
 * build or load keeps the indexes being served.
 */
export async function refreshIndexes(deps: ServerDeps, build: () => Promise<boolean> = buildIndexes): Promise<boolean> {
  if (!(await build())) {
    console.error("[assistant] index refresh: the build failed; still serving the previous indexes");
    return false;
  }
  const { embedder, reason } = embedderFromEnv();
  const loaded = await loadRetrievers(deps.config.dataDir, embedder, reason);
  if (!Object.keys(loaded.retrievers).length) {
    console.error("[assistant] index refresh: nothing loaded; still serving the previous indexes");
    return false;
  }
  const swap = <T>(target: Partial<Record<SiteId, T>> | undefined, next: Partial<Record<SiteId, T>>) => {
    if (!target) return;
    for (const k of Object.keys(target) as SiteId[]) if (!(k in next)) delete target[k];
    Object.assign(target, next);
  };
  swap(deps.retrievers, loaded.retrievers);
  swap(deps.lexical, loaded.lexical);
  swap(deps.fallbacks, loaded.fallbacks);
  swap(deps.supplementary, loaded.supplementary);
  console.error(`[assistant] index refresh: serving ${Object.keys(loaded.retrievers).join(", ")}`);
  return true;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const deps = await loadServerDeps(config);
  const { model, retrievers } = deps;
  const server = buildServer(deps);
  server.listen(config.port, config.host, () => {
    console.log(`[assistant] ${model.model} on http://${config.host}:${config.port} (sites: ${Object.keys(retrievers).join(", ")})`);
  });
  // ASSISTANT_REFRESH_MINUTES keeps a long-running server on the docs as published: off (0) by default.
  const every = Number(process.env.ASSISTANT_REFRESH_MINUTES ?? 0);
  if (every > 0) {
    let running = false;
    setInterval(() => {
      if (running) return;
      running = true;
      void refreshIndexes(deps).finally(() => { running = false; });
    }, Math.max(5, every) * 60_000).unref();
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}

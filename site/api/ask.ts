/**
 * Ask AI — TEST function for the Vercel-native docs assistant (Walrus).
 *
 * TEST SCAFFOLD, not production. It is a self-contained stand-in for the real
 * pipeline in `@sui-docs/assistant` (a private package in another repo), written
 * so the Vercel-native shape — build-time index, serverless answer, Upstash
 * rate-limit and spend cap — can be exercised on a preview. The retriever here
 * is a simple lexical scorer, not the real BM25 + claim-check pipeline.
 *
 * Request:  POST /api/ask   { "question": string, "history"?: string[] }
 * Response: { answer, citations: [{url, quote}], uncertain }
 *
 * Env (set on the Vercel project):
 *   ANTHROPIC_API_KEY                         required to answer
 *   UPSTASH_REDIS_REST_URL / _REST_TOKEN      enable rate-limit + spend cap (shared across sites)
 *   ASSISTANT_MODEL                           optional, default claude-opus-5-5
 * Without the Upstash vars the function still answers but enforces no limits —
 * acceptable for a preview, NOT for production.
 */
import Anthropic from "@anthropic-ai/sdk";
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import indexData from "../static/assistant-index.json";

const SITE = "walrus";
const MODEL = process.env.ASSISTANT_MODEL || "claude-opus-5-5";
const MONTHLY_CAP = Number(process.env.ASSISTANT_MONTHLY_TOKEN_CAP || 30_000_000);
const DAILY_CAP = Number(process.env.ASSISTANT_DAILY_TOKEN_CAP || 3_000_000);
const TOP_K = 6;

interface Passage { id: string; url: string; title: string; text: string; }

// --- shared state (optional): one Upstash DB holds limits + the combined spend cap.
let redis: Redis | null = null;
try {
  if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) redis = Redis.fromEnv();
} catch { redis = null; }
const perMinute = redis && new Ratelimit({ redis, prefix: `rl:${SITE}:m`, limiter: Ratelimit.slidingWindow(6, "1 m") });
const perDay = redis && new Ratelimit({ redis, prefix: `rl:${SITE}:d`, limiter: Ratelimit.slidingWindow(60, "1 d") });

const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

// The build-time index, inlined into the function by esbuild at build time, so
// there is no filesystem read, no HTTP hop, and nothing to block behind Vercel's
// deployment protection.
const INDEX = indexData as unknown as Passage[];

const tokenize = (s: string) => (s.toLowerCase().match(/[a-z0-9]{2,}/g) || []);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

// Lexical score: query-term frequency in the passage, length-normalised. Test-grade.
function retrieve(passages: Passage[], question: string): Passage[] {
  const q = new Set(tokenize(question));
  if (!q.size) return [];
  return passages
    .map((p) => {
      const toks = tokenize(p.text + " " + p.title);
      let hits = 0;
      for (const t of toks) if (q.has(t)) hits++;
      return { p, score: hits / Math.sqrt(toks.length || 1) };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, TOP_K)
    .map((x) => x.p);
}

// Parse the model's JSON, tolerating a truncated response or unescaped quotes
// inside the cited doc text: salvage at least the answer string in that case.
function parseAnswer(text: string): { answer: string; citations: { url: string; quote: string }[] } {
  const slice = text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
  try {
    const o = JSON.parse(slice);
    return { answer: String(o.answer || "").trim(), citations: Array.isArray(o.citations) ? o.citations : [] };
  } catch { /* fall through to salvage */ }
  const m = text.match(/"answer"\s*:\s*"((?:\\.|[^"\\])*)"/);
  if (m) {
    try { return { answer: (JSON.parse(`"${m[1]}"`) as string).trim(), citations: [] }; }
    catch { return { answer: m[1].trim(), citations: [] }; }
  }
  return { answer: text.trim(), citations: [] };
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });

  const question = String(req.body?.question || "").trim();
  if (!question) return res.status(400).json({ error: "empty question" });
  if (question.length > 1000) return res.status(400).json({ error: "question too long" });

  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "0.0.0.0";

  // 1) Rate limit — soft (fail open on a store hiccup).
  if (perMinute && perDay) {
    try {
      const [m, d] = await Promise.all([perMinute.limit(ip), perDay.limit(ip)]);
      if (!m.success || !d.success) {
        res.setHeader("retry-after", String(Math.ceil((Math.max(m.reset, d.reset) - Date.now()) / 1000)));
        return res.status(429).json({ error: "rate limited" });
      }
    } catch { /* fail open */ }
  }

  // 2) Spend cap — hard ceiling, fail CLOSED (a read error counts as over-cap).
  if (redis) {
    try {
      const [m, d] = await redis.mget<(number | null)[]>(`tokens:${month()}`, `tokens:${day()}`);
      if ((m ?? 0) >= MONTHLY_CAP || (d ?? 0) >= DAILY_CAP) return res.status(503).json({ error: "capacity" });
    } catch {
      return res.status(503).json({ error: "capacity" });
    }
  }

  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "assistant not configured" });

  // 3) Retrieve from the prebuilt index and ask the model to answer only from it.
  const passages = retrieve(INDEX, question);
  if (!passages.length) {
    return res.status(200).json({ answer: "I couldn't find anything about that in the Walrus docs.", citations: [], uncertain: true });
  }
  const context = passages.map((p, i) => `[${i + 1}] ${p.title} <${p.url}>\n${p.text}`).join("\n\n");
  const system =
    "You answer questions using ONLY the numbered Walrus documentation passages provided. " +
    "Quote exact phrases from them to support each claim. If the passages do not cover the question, say so plainly. " +
    'Reply with ONLY strict JSON: {"answer": string, "citations": [{"url": string, "quote": string}]}. No prose outside the JSON.';

  const anthropic = new Anthropic();
  let usage = { input: 0, output: 0 };
  let text = "";
  try {
    const resp = await anthropic.messages.create({
      model: MODEL,
      max_tokens: 2048,
      system,
      messages: [{ role: "user", content: `Passages:\n\n${context}\n\nQuestion: ${question}` }],
    });
    usage = { input: resp.usage?.input_tokens ?? 0, output: resp.usage?.output_tokens ?? 0 };
    text = resp.content.map((b: any) => (b.type === "text" ? b.text : "")).join("");
  } catch (err: any) {
    return res.status(502).json({ error: "model call failed", detail: String(err?.message || err).slice(0, 200) });
  }
  const parsed = parseAnswer(text);

  // 4) Charge the real usage to the shared counters (so the cap is accurate across sites).
  if (redis) {
    const used = usage.input + usage.output;
    if (used > 0) {
      try {
        await redis
          .pipeline()
          .incrby(`tokens:${month()}`, used).expire(`tokens:${month()}`, 60 * 60 * 24 * 62)
          .incrby(`tokens:${day()}`, used).expire(`tokens:${day()}`, 60 * 60 * 24 * 2)
          .exec();
      } catch { /* non-fatal: the next pre-check still guards the cap */ }
    }
  }

  // 5) Claim-check-lite: keep only citations whose quote really appears in a
  // retrieved passage, then dedupe by URL and attach the page title.
  const haystack = norm(passages.map((p) => p.text).join(" "));
  const seen = new Set<string>();
  const titleFor = (url: string) =>
    INDEX.find((p) => p.url === url)?.title ||
    (url.split("/").filter(Boolean).pop() || url).replace(/[-_]/g, " ").replace(/\b\w/g, (m) => m.toUpperCase());
  const citations = (parsed.citations || [])
    .filter((c) => c.quote && haystack.includes(norm(c.quote).slice(0, 60)))
    .map((c) => ({ url: c.url, title: titleFor(c.url) }))
    .filter((c) => !seen.has(c.url) && Boolean(seen.add(c.url)));

  return res.status(200).json({
    answer: String(parsed.answer || "").trim(),
    citations,
    uncertain: citations.length === 0,
  });
}

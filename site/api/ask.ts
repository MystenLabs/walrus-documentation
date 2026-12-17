/**
 * Ask Walrus AI — the real @mystenlabs/docs-assistant pipeline, vendored and run on
 * Vercel. BM25 retrieval over the build-time Walrus index, query translation,
 * the composed house style, and the real claim-check, wrapped with per-IP rate
 * limits and a combined token spend cap (Upstash). Replaces the lexical scaffold.
 *
 *   POST /api/ask  { "question": string, "history"?: string[], "page"?: string }
 *   -> { answer, citations: [{url,title,quote}], uncertain }
 *
 * Env: ANTHROPIC_API_KEY (required); UPSTASH_REDIS_REST_URL/_TOKEN (limits);
 * ASSISTANT_MODEL, ASSISTANT_TRANSLATE_MODEL, ASSISTANT_* caps (optional).
 */
import { Redis } from "@upstash/redis";
import { Ratelimit } from "@upstash/ratelimit";
import type { AnswerDeps } from "@mystenlabs/docs-assistant/answer";
import type { Passage } from "@mystenlabs/docs-assistant/index/chunk";
import indexPassages from "../src/walrus-index.json";

export const maxDuration = 60;

const MONTHLY_CAP = Number(process.env.ASSISTANT_MONTHLY_TOKEN_CAP || 30_000_000);
const DAILY_CAP = Number(process.env.ASSISTANT_DAILY_TOKEN_CAP || 3_000_000);

let redis: Redis | null = null;
try { if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) redis = Redis.fromEnv(); } catch { redis = null; }
const perMinute = redis && new Ratelimit({ redis, prefix: "rl:walrus:m", limiter: Ratelimit.slidingWindow(6, "1 m") });
const perDay = redis && new Ratelimit({ redis, prefix: "rl:walrus:d", limiter: Ratelimit.slidingWindow(60, "1 d") });
const month = () => new Date().toISOString().slice(0, 7);
const day = () => new Date().toISOString().slice(0, 10);

// @mystenlabs/docs-assistant is ESM-only; this function is bundled as CommonJS,
// so a static import compiles to require() and throws ERR_REQUIRE_ESM. Load it
// via dynamic import() on the first request instead, and cache the built deps.
type Answer = typeof import("@mystenlabs/docs-assistant/answer")["answer"];
let LOADED: Promise<{ answer: Answer; deps: AnswerDeps }> | null = null;
function load() {
  if (!LOADED) {
    LOADED = (async () => {
      const [{ answer }, { Bm25Retriever }, { AnthropicModel }, { isSupplementary }, { loadConfig }] = await Promise.all([
        import("@mystenlabs/docs-assistant/answer"),
        import("@mystenlabs/docs-assistant/index/retrieve"),
        import("@mystenlabs/docs-assistant/model"),
        import("@mystenlabs/docs-assistant/context"),
        import("@mystenlabs/docs-assistant/config"),
      ]);
      const config = loadConfig();
      const passages = indexPassages as unknown as Passage[];
      const extra = passages.filter(isSupplementary);
      const supplementary = extra.length ? new Bm25Retriever(extra) : undefined;
      const docs = extra.length ? passages.filter((p) => !isSupplementary(p)) : passages;
      const bm25 = new Bm25Retriever(docs);
      const model = new AnthropicModel({ model: config.model, effort: config.answerEffort, fallbacks: config.fallbacks });
      const translator = config.translate ? new AnthropicModel({ model: config.translateModel, fallbacks: false }) : undefined;
      const deps: AnswerDeps = {
        retriever: bm25, model, topK: config.topK, maxOutputTokens: config.maxOutputTokens,
        maxDroppedShare: config.maxDroppedShare, translator, lexical: bm25, supplementary,
      };
      return { answer, deps };
    })();
  }
  return LOADED;
}

export default async function handler(req: any, res: any) {
  if (req.method !== "POST") return res.status(405).json({ error: "POST only" });
  const question = String(req.body?.question || "").trim();
  if (!question) return res.status(400).json({ error: "empty question" });
  if (question.length > 1000) return res.status(400).json({ error: "question too long" });
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "0.0.0.0";

  // Rate limit — soft (fail open on a store hiccup).
  if (perMinute && perDay) {
    try {
      const [m, d] = await Promise.all([perMinute.limit(ip), perDay.limit(ip)]);
      if (!m.success || !d.success) {
        res.setHeader("retry-after", String(Math.ceil((Math.max(m.reset, d.reset) - Date.now()) / 1000)));
        return res.status(429).json({ error: "rate limited" });
      }
    } catch { /* fail open */ }
  }
  // Spend cap — hard, fail closed.
  if (redis) {
    try {
      const [m, d] = await redis.mget<(number | null)[]>(`tokens:${month()}`, `tokens:${day()}`);
      if ((m ?? 0) >= MONTHLY_CAP || (d ?? 0) >= DAILY_CAP) return res.status(503).json({ error: "capacity" });
    } catch { return res.status(503).json({ error: "capacity" }); }
  }
  if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: "assistant not configured" });

  const history = Array.isArray(req.body?.history)
    ? req.body.history.filter((x: any) => typeof x === "string").slice(-6).map((content: string) => ({ role: "user" as const, content }))
    : undefined;

  let result;
  try {
    const { answer, deps } = await load();
    result = await answer({ question, site: "walrus", history, page: req.body?.page }, deps);
  } catch (err: any) {
    return res.status(502).json({ error: "answer failed", detail: String(err?.message || err).slice(0, 200) });
  }

  if (redis) {
    const used = (result.usage?.input_tokens || 0) + (result.usage?.output_tokens || 0);
    if (used > 0) {
      try {
        await redis.pipeline()
          .incrby(`tokens:${month()}`, used).expire(`tokens:${month()}`, 60 * 60 * 24 * 62)
          .incrby(`tokens:${day()}`, used).expire(`tokens:${day()}`, 60 * 60 * 24 * 2)
          .exec();
      } catch { /* non-fatal */ }
    }
  }

  return res.status(200).json({ answer: result.answer, citations: result.citations, uncertain: result.uncertain });
}

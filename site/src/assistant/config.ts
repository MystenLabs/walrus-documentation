/**
 * Every setting the assistant reads from the environment, in one place, so the
 * README's table and the code cannot drift apart without a reviewer noticing.
 */
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function num(env: NodeJS.ProcessEnv, key: string, fallback: number): number {
  const raw = env[key];
  if (raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) throw new Error(`${key} must be a number, got ${JSON.stringify(raw)}`);
  return n;
}

export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

export interface Config {
  dataDir: string;
  /** Model for answers. Sonnet 5.5 by default; claude-opus-5-5 is the higher-quality option. */
  model: string;
  /** Model for the replay grader. */
  graderModel: string;
  /** Small model that turns non-English questions into English search queries. Called without effort or thinking settings. */
  translateModel: string;
  /** Off with ASSISTANT_TRANSLATE=0; retrieval then uses the question as asked. */
  translate: boolean;
  effort: Effort;
  /** Effort for the answer model alone (ASSISTANT_ANSWER_EFFORT); the grader, judge and verifier keep `effort`. */
  answerEffort: Effort;
  /** Ask the API to re-run a declined request on Anthropic's recommended fallback model. */
  fallbacks: boolean;
  maxOutputTokens: number;
  /** Passages retrieved per question. */
  topK: number;
  /** Share of claims that may fail the quote check before the answer is marked uncertain. */
  maxDroppedShare: number;
  port: number;
  host: string;
  /** Trust X-Forwarded-For. Only behind a proxy that sets it, or any caller can pick its own IP. */
  trustProxy: boolean;
  ratePerMinute: number;
  ratePerDay: number;
  /** Monthly cap in tokens (input + output + cache reads + cache writes). Always enforced. */
  monthlyTokenCap: number;
  /**
   * The reCAPTCHA Enterprise site key the widget gets an action token for with each question. The
   * load balancer (Cloud Armor) checks the tokens; the server does not. Empty for none.
   */
  recaptchaSiteKey: string;
  /** Tokens in a UTC day: a flood can spend this much, not the month. */
  dailyTokenCap: number;
  /** Answers in flight at once, in all and per caller. */
  maxInFlight: number;
  maxInFlightPerCaller: number;
  /** Questions per minute and per day from all callers together. */
  globalPerMinute: number;
  globalPerDay: number;
  /** Optional monthly cap in USD. Enforced only when all four prices below are set. */
  monthlyUsdCap?: number;
  priceInputPerMTok?: number;
  priceOutputPerMTok?: number;
  priceCacheReadPerMTok?: number;
  priceCacheWritePerMTok?: number;
  /**
   * Extra browser origins allowed to call the server for any site (staging,
   * previews). Each docs site's own origin from src/sites.ts is always allowed
   * for that site; see src/cors.ts.
   */
  corsOrigins: string[];
  /** Allow http://localhost and 127.0.0.1 origins on any port. On by default when the server listens on loopback. */
  corsLocalhost: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const effort = (env.ASSISTANT_EFFORT || "medium") as Effort;
  if (env.ASSISTANT_ANSWER_EFFORT && !["low", "medium", "high", "xhigh", "max"].includes(env.ASSISTANT_ANSWER_EFFORT)) {
    throw new Error(`ASSISTANT_ANSWER_EFFORT must be low, medium, high, xhigh or max, got ${env.ASSISTANT_ANSWER_EFFORT}`);
  }
  if (!["low", "medium", "high", "xhigh", "max"].includes(effort)) {
    throw new Error(`ASSISTANT_EFFORT must be low, medium, high, xhigh or max, got ${effort}`);
  }
  const optional = (key: string) => (env[key] ? num(env, key, 0) : undefined);
  return {
    dataDir: env.ASSISTANT_DATA_DIR || join(PACKAGE_ROOT, ".data"),
    // Opus 5.5 at low effort, from 14 December 2026: on the replays it matched or beat Kapa on accuracy (Walrus helpful
    // 66 of 85 to Kapa's 57, harmful 4 to 10) at about 12 s an answer; medium effort stalled past 5 minutes on some
    // questions, and Sonnet 5.5 was preferred to Kapa's answers half as often on Sui.
    model: env.ASSISTANT_MODEL || "claude-opus-5-5",
    // The replay grader and judge stay on Sonnet 5.5, so runs before and after the answer model changed compare.
    graderModel: env.ASSISTANT_GRADER_MODEL || "claude-sonnet-5-5",
    translateModel: env.ASSISTANT_TRANSLATE_MODEL || "claude-haiku-4-5",
    translate: env.ASSISTANT_TRANSLATE !== "0",
    effort,
    answerEffort: (env.ASSISTANT_ANSWER_EFFORT || "low") as Effort,
    fallbacks: env.ASSISTANT_FALLBACKS !== "0",
    maxOutputTokens: num(env, "ASSISTANT_MAX_OUTPUT_TOKENS", 8000),
    topK: num(env, "ASSISTANT_TOP_K", 8),
    maxDroppedShare: num(env, "ASSISTANT_MAX_DROPPED_SHARE", 0.34),
    port: num(env, "PORT", 8787),
    host: env.HOST || "127.0.0.1",
    trustProxy: env.ASSISTANT_TRUST_PROXY === "1",
    ratePerMinute: num(env, "ASSISTANT_RATE_PER_MINUTE", 6),
    ratePerDay: num(env, "ASSISTANT_RATE_PER_DAY", 60),
    monthlyTokenCap: num(env, "ASSISTANT_MONTHLY_TOKEN_CAP", 30_000_000),
    monthlyUsdCap: optional("ASSISTANT_MONTHLY_USD_CAP"),
    recaptchaSiteKey: (env.ASSISTANT_RECAPTCHA_SITE_KEY || "").trim(),
    // About a tenth of the month: an ordinary busy day is under a twentieth.
    dailyTokenCap: num(env, "ASSISTANT_DAILY_TOKEN_CAP", Math.round(num(env, "ASSISTANT_MONTHLY_TOKEN_CAP", 30_000_000) / 10)),
    maxInFlight: num(env, "ASSISTANT_MAX_IN_FLIGHT", 8),
    maxInFlightPerCaller: num(env, "ASSISTANT_MAX_IN_FLIGHT_PER_IP", 1),
    // About 400 questions a week: a busy minute has a few, a busy day under a hundred.
    globalPerMinute: num(env, "ASSISTANT_GLOBAL_RATE_PER_MINUTE", 30),
    globalPerDay: num(env, "ASSISTANT_GLOBAL_RATE_PER_DAY", 1500),
    priceInputPerMTok: optional("ASSISTANT_PRICE_INPUT_PER_MTOK"),
    priceOutputPerMTok: optional("ASSISTANT_PRICE_OUTPUT_PER_MTOK"),
    priceCacheReadPerMTok: optional("ASSISTANT_PRICE_CACHE_READ_PER_MTOK"),
    priceCacheWritePerMTok: optional("ASSISTANT_PRICE_CACHE_WRITE_PER_MTOK"),
    corsOrigins: (env.ASSISTANT_CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean),
    corsLocalhost: env.ASSISTANT_CORS_LOCALHOST ? env.ASSISTANT_CORS_LOCALHOST === "1" : ["127.0.0.1", "localhost", "::1"].includes(env.HOST || "127.0.0.1"),
  };
}

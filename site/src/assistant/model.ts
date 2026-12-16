/**
 * The one place the assistant talks to a model.
 *
 * Everything above this file sees `ModelClient`, so tests, the replay's
 * --dry-run and local development run on `StubModel` with no network and no
 * spend, and only `AnthropicModel` can cost money.
 *
 * API choices, for the Claude 5.5 models (see the README for why each matters):
 * - Always streamed. Replies are short, but streaming is what the chat widget
 *   needs and it keeps long requests clear of HTTP timeouts.
 * - Structured output (`output_config.format`) so the reply parses as JSON
 *   every time and the claim check never has to guess what the model meant.
 * - No `thinking` parameter. Sonnet 5.5 and Opus 5.5 think adaptively by
 *   default, and `budget_tokens` is rejected on both. Depth is set by `effort`.
 * - The system prompt is a cached block. It is the only part of the request
 *   that repeats; passages and the question change every time.
 * - `fallbacks: "default"` (beta) so a request a safety classifier declines is
 *   re-run on Anthropic's recommended fallback model instead of failing.
 * - A per-call timeout (ASSISTANT_MODEL_TIMEOUT_MS, 180 seconds by default)
 *   covering the whole streamed call, not only the wait for headers. On
 *   9 December 2026 one replay question hung for over ten minutes; now the
 *   call is aborted and throws `ModelTimeoutError`, which the replay's
 *   withRetry treats as transient and retries.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { Effort } from "./config";

export interface ModelUsage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

export const ZERO_USAGE: ModelUsage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

export function addUsage(a: ModelUsage, b: ModelUsage): ModelUsage {
  return {
    input_tokens: a.input_tokens + b.input_tokens,
    output_tokens: a.output_tokens + b.output_tokens,
    cache_read_input_tokens: a.cache_read_input_tokens + b.cache_read_input_tokens,
    cache_creation_input_tokens: a.cache_creation_input_tokens + b.cache_creation_input_tokens,
  };
}

export interface ModelRequest {
  /** Lets the stub tell the calls apart. */
  purpose: "answer" | "grade" | "grade_written" | "translate" | "judge";
  system: string;
  user: string;
  schema: Record<string, unknown>;
  maxTokens: number;
  /** Structured inputs the prompt was built from. Never sent to the API; the stub reads them. */
  meta?: Record<string, unknown>;
}

export interface ModelResponse {
  text: string;
  usage: ModelUsage;
  model: string;
  stopReason: string;
}

export interface ModelClient {
  readonly model: string;
  generate(req: ModelRequest, onText?: (delta: string) => void): Promise<ModelResponse>;
}

/** Default per-call timeout, from ASSISTANT_MODEL_TIMEOUT_MS (milliseconds), else 180 seconds. */
export function defaultModelTimeoutMs(env: NodeJS.ProcessEnv = process.env): number {
  const v = Number(env.ASSISTANT_MODEL_TIMEOUT_MS);
  return env.ASSISTANT_MODEL_TIMEOUT_MS && Number.isFinite(v) && v > 0 ? v : 180_000;
}

/** A model call that ran past its timeout and was aborted. Transient: the replay retries it. */
export class ModelTimeoutError extends Error {
  readonly code = "ETIMEDOUT";
  constructor(readonly ms: number, readonly purpose: string) {
    super(`model call (${purpose}) timed out after ${ms} ms`);
    this.name = "ModelTimeoutError";
  }
}

/** The part of the Anthropic client this file uses, so tests can pass a fake. */
export type AnthropicLike = Pick<Anthropic, "beta">;

export interface AnthropicModelOptions {
  model: string;
  /** Omitted for models that do not take `effort` (Haiku 4.5 rejects it). */
  effort?: Effort;
  fallbacks: boolean;
  client?: AnthropicLike;
  /** Abort a call that takes longer than this. Defaults to defaultModelTimeoutMs(). */
  timeoutMs?: number;
}

export class AnthropicModel implements ModelClient {
  readonly model: string;
  readonly timeoutMs: number;
  private readonly client: AnthropicLike;

  constructor(private readonly opts: AnthropicModelOptions) {
    this.model = opts.model;
    this.client = opts.client ?? new Anthropic();
    this.timeoutMs = opts.timeoutMs ?? defaultModelTimeoutMs();
  }

  async generate(req: ModelRequest, onText?: (delta: string) => void): Promise<ModelResponse> {
    // Our own controller, not the SDK's `timeout` option: that one stops at the
    // response headers, and a stream that stalls after them would hang forever.
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, this.timeoutMs);
    try {
      return await this.call(req, controller.signal, onText);
    } catch (e) {
      if (timedOut) throw new ModelTimeoutError(this.timeoutMs, req.purpose);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  private async call(req: ModelRequest, signal: AbortSignal, onText?: (delta: string) => void): Promise<ModelResponse> {
    const stream = this.client.beta.messages.stream({
      model: this.model,
      max_tokens: req.maxTokens,
      system: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: req.user }],
      output_config: {
        ...(this.opts.effort ? { effort: this.opts.effort } : {}),
        format: { type: "json_schema", schema: req.schema },
      },
      ...(this.opts.fallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
    }, { signal });
    if (onText) {
      stream.on("text", (delta) => onText(delta));
    }
    const msg = await stream.finalMessage();
    const text = msg.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join("");
    const u = msg.usage;
    return {
      text,
      model: msg.model,
      stopReason: msg.stop_reason ?? "unknown",
      usage: {
        input_tokens: u.input_tokens ?? 0,
        output_tokens: u.output_tokens ?? 0,
        cache_read_input_tokens: u.cache_read_input_tokens ?? 0,
        cache_creation_input_tokens: u.cache_creation_input_tokens ?? 0,
      },
    };
  }
}

/** Rough token count for text we never send: four characters a token. */
export function roughTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export type StubHandler = (req: ModelRequest) => unknown;

/**
 * A model that makes no network calls. By default it answers by quoting the
 * first sentence of the first two passages it was given (so its claims pass
 * the quote check), declines when it was given none, and grades by looking for
 * the answer's sentences in the passages. Tests pass a handler to make it say
 * anything else, including fabricated quotes.
 */
export class StubModel implements ModelClient {
  readonly model = "stub";
  readonly calls: ModelRequest[] = [];

  constructor(private readonly handler: StubHandler = defaultStub) {}

  async generate(req: ModelRequest, onText?: (delta: string) => void): Promise<ModelResponse> {
    this.calls.push(req);
    const out = this.handler(req);
    const text = typeof out === "string" ? out : JSON.stringify(out);
    // Stream in small pieces so the incremental parser is exercised the way a real stream would.
    if (onText) for (let i = 0; i < text.length; i += 17) onText(text.slice(i, i + 17));
    return {
      text,
      model: this.model,
      stopReason: "end_turn",
      usage: { input_tokens: roughTokens(req.system + req.user), output_tokens: roughTokens(text), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    };
  }
}

interface StubPassage { ref: string; text: string }

function firstSentence(text: string): string {
  for (const para of text.split(/\n\s*\n/)) {
    const line = para.trim();
    if (!line || line.startsWith("```") || line.startsWith("|") || line.startsWith("#")) continue;
    const m = line.replace(/\s+/g, " ").match(/^(.{20,400}?[.!?])(\s|$)/);
    if (m) return m[1];
    if (line.length >= 20) return line.replace(/\s+/g, " ").slice(0, 200);
  }
  return "";
}

export function defaultStub(req: ModelRequest): unknown {
  const passages = (req.meta?.passages as StubPassage[] | undefined) ?? [];
  if (req.purpose === "translate") {
    const q = String(req.meta?.question ?? req.user);
    return { language: "xx", is_english: false, english: `[en] ${q}`, queries: [] };
  }
  if (req.purpose === "grade" || req.purpose === "grade_written") {
    const answers = (req.meta?.answers as string[] | undefined) ?? [];
    const norm = (t: string) => t.replace(/\s+/g, " ").toLowerCase();
    const gradeOne = (answer = "") => {
      if (/(don't know|do not know|not (?:contain|cover|include)|couldn't find|could not find|sorry|ask me a question|glad to help)/i.test(answer)) {
        return { declined: true, answers_question: false, claims: [], reason: "stub: the answer declines" };
      }
      // Each sentence is a claim: supported when it is in the material, unverified otherwise. The stub never contradicts.
      const claims = answer.split(/(?<=[.!?])\s+/).map((t) => t.replace(/\s*\[\d+\]$/, "").trim()).filter((t) => t.length >= 20).slice(0, 12)
        .map((t) => {
          const page = (passages as Array<StubPassage & { url?: string }>).find((p) => norm(p.text).includes(norm(t)));
          return page ? { claim: t.slice(0, 120), verdict: "supported", page: page.url ?? "" } : { claim: t.slice(0, 120), verdict: "unverified", page: "" };
        });
      return { declined: false, answers_question: true, claims, reason: "stub" };
    };
    if (req.purpose === "grade_written") {
      // A must-cover fact counts as covered when the answer repeats a stretch of its quote.
      const facts = (req.meta?.mustCover as Array<{ quote: string }> | undefined) ?? [];
      const answer = norm(answers[0] ?? "");
      const must_cover = facts.map((f, i) => ({ item: i + 1, covered: norm(f.quote).length >= 20 && answer.includes(norm(f.quote).slice(0, 40)) }));
      return { ...gradeOne(answers[0]), must_cover };
    }
    return { decline_appropriate: false, answer_a: gradeOne(answers[0]), answer_b: gradeOne(answers[1]) };
  }
  const claims = passages.slice(0, 2).flatMap((p) => {
    const s = firstSentence(p.text);
    return s ? [{ text: s, passage_id: p.ref, quote: s }] : [];
  });
  return claims.length
    ? { language: "en", core_ask: "", kind: "answer", core_answered: true, claims, missing: [], related_passage_ids: [], message: "" }
    : { language: "en", core_ask: "", kind: "not_covered", core_answered: false, claims: [], missing: ["stub: no passages"], related_passage_ids: passages.slice(0, 2).map((p) => p.ref), message: "" };
}

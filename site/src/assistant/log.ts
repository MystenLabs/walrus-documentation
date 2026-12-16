/**
 * The question log: one JSON line per answered question, the record the
 * dashboard reads instead of Kapa's API once the assistant is live.
 *
 * Field names follow what tools/data_report/app/kapa.py produces from Kapa
 * (question, answer, is_uncertain, timestamp, thread_id, conversation_id,
 * user_id, origin_url, integration_type, custom_tags), so a reader written for
 * `kapa_raw.question_answers` can read these lines with no field mapping. The
 * assistant's own fields (citations, reasons, tokens, latency, feedback) are
 * extra keys those readers ignore. The README has the full table.
 */
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AnswerResult } from "./answer";
import { SITES, type SiteId } from "./sites";

export type Channel = "chat" | "mcp" | "replay";
export type Rating = "up" | "down";

export interface QuestionRecord {
  id: string;
  /** ISO 8601, UTC. Kapa: `timestamp`. */
  time: string;
  /** Same value under Kapa's name, so the dashboard's readers work unchanged. */
  timestamp: string;
  site: SiteId;
  /** Page the question was asked from. Kapa: `origin_url`. */
  page: string;
  origin_url: string;
  channel: Channel;
  /** Kapa's label for the channel: the site's widget name, or "Hosted MCP Server". */
  integration_type: string;
  /** Groups follow-up questions. Kapa: `thread_id` and `conversation_id` (always equal there too). */
  thread_id: string;
  conversation_id: string;
  /** Anonymous id the widget keeps per browser, when it sends one. Never an IP. */
  user_id: string | null;
  question: string;
  answer: string;
  citations: Array<{ url: string; title: string; quote: string }>;
  uncertain: boolean;
  /** Kapa: `is_uncertain`. */
  is_uncertain: boolean;
  reasons: string[];
  /** answer, partial, not_covered, conversational, out_of_scope, or none (no model call). */
  kind: string;
  custom_tags: string[];
  model: string;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  latency_ms: number;
  /** Answer calls made: 2 when the core ask went unanswered and the search was rewritten and retried. */
  attempts: number;
  /**
   * When the question was translated or rewritten for search: why (non_english
   * or weak_retrieval), its language, the English question, the extra queries,
   * the original's best BM25 score, and the call's tokens.
   */
  query_prep: {
    reason: string;
    language: string;
    english: string;
    queries: string[];
    top_score: number | null;
    model: string;
    input_tokens: number;
    output_tokens: number;
  } | null;
  /**
   * What retrieval added beyond the question's own results: the page it was
   * asked from (normalized) and how many of its sections were used, passages
   * from other sites (the site's fallback), and whether it was a question
   * about the reader's own wallet. Null for records written before 10 December.
   */
  retrieval_context: { page: string | null; page_passages: number; fallback_passages: number; self_service: boolean } | null;
  /** Set later by POST /feedback. */
  feedback: { rating: Rating; time: string; comment?: string } | null;
}

export function integrationType(site: SiteId, channel: Channel): string {
  if (channel === "mcp") return "Hosted MCP Server";
  if (channel === "replay") return "replay";
  return SITES[site].kapaIntegration;
}

export interface RecordInput {
  site: SiteId;
  channel: Channel;
  question: string;
  page?: string;
  threadId?: string;
  userId?: string;
  /** Kapa's custom_tags; the widget's pilot cohort is "cohort:<name>". */
  tags?: string[];
  result: AnswerResult;
  time?: Date;
}

export function toRecord(input: RecordInput): QuestionRecord {
  const time = (input.time ?? new Date()).toISOString();
  const id = input.result.id || randomUUID();
  const thread = input.threadId || id;
  const page = input.page ?? "";
  return {
    id,
    time,
    timestamp: time,
    site: input.site,
    page,
    origin_url: page,
    channel: input.channel,
    integration_type: integrationType(input.site, input.channel),
    thread_id: thread,
    conversation_id: thread,
    user_id: input.userId ?? null,
    question: input.question,
    answer: input.result.answer,
    citations: input.result.citations,
    uncertain: input.result.uncertain,
    is_uncertain: input.result.uncertain,
    reasons: input.result.reasons,
    kind: input.result.kind,
    custom_tags: input.tags ?? [],
    model: input.result.model,
    input_tokens: input.result.usage.input_tokens,
    output_tokens: input.result.usage.output_tokens,
    cache_read_input_tokens: input.result.usage.cache_read_input_tokens,
    cache_creation_input_tokens: input.result.usage.cache_creation_input_tokens,
    latency_ms: input.result.latencyMs,
    attempts: input.result.attempts,
    query_prep: input.result.queryPrep
      ? {
          reason: input.result.queryPrep.reason,
          language: input.result.queryPrep.language,
          english: input.result.queryPrep.english,
          queries: input.result.queryPrep.queries,
          top_score: input.result.queryPrep.topScore === null ? null : Math.round(input.result.queryPrep.topScore * 100) / 100,
          model: input.result.queryPrep.model,
          input_tokens: input.result.queryPrep.usage.input_tokens + input.result.queryPrep.usage.cache_read_input_tokens,
          output_tokens: input.result.queryPrep.usage.output_tokens,
        }
      : null,
    retrieval_context: input.result.context
      ? { page: input.result.context.page, page_passages: input.result.context.pagePassages, fallback_passages: input.result.context.fallbackPassages, self_service: input.result.context.selfService }
      : null,
    feedback: null,
  };
}

/**
 * Append-only JSONL, except feedback, which rewrites the file. At ~400
 * questions a week a rewrite is a few hundred kilobytes; it goes through a
 * temp file and a rename so a crash leaves the old file, not half of one.
 * Writes are serialised in-process; run one server per log file.
 */
export class QuestionLog {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(readonly path: string) {}

  private serial<T>(fn: () => T): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.catch(() => undefined);
    return next;
  }

  append(record: QuestionRecord): Promise<void> {
    return this.serial(() => {
      mkdirSync(dirname(this.path), { recursive: true });
      appendFileSync(this.path, JSON.stringify(record) + "\n");
    });
  }

  readAll(): QuestionRecord[] {
    if (!existsSync(this.path)) return [];
    return readFileSync(this.path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as QuestionRecord);
  }

  /**
   * false when no record has that id. A later call replaces the rating; a
   * comment, once given, is kept unless a new one replaces it.
   */
  setFeedback(id: string, rating: Rating, opts: { comment?: string; time?: Date } = {}): Promise<boolean> {
    const time = opts.time ?? new Date();
    return this.serial(() => {
      if (!existsSync(this.path)) return false;
      let found = false;
      const lines = readFileSync(this.path, "utf8").split("\n").filter(Boolean).map((l) => {
        const r = JSON.parse(l) as QuestionRecord;
        if (r.id !== id) return l;
        found = true;
        const comment = opts.comment ?? r.feedback?.comment;
        return JSON.stringify({ ...r, feedback: { rating, time: time.toISOString(), ...(comment ? { comment } : {}) } });
      });
      if (!found) return false;
      const tmp = `${this.path}.tmp`;
      writeFileSync(tmp, lines.join("\n") + "\n");
      renameSync(tmp, this.path);
      return true;
    });
  }
}

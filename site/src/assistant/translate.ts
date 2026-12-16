/**
 * Better search queries for questions keyword search handles badly: ones
 * asked in another language, and ones whose wording misses the docs'
 * vocabulary ("frezeeble", "admin cap with store").
 *
 * One small model call (Haiku 4.5 by default) does both jobs. It returns the
 * question in English and two or three alternative queries in the docs'
 * terms: fixed typos, Move and SDK names, the concept behind the wording.
 * Retrieval runs on the original and each alternative and merges the lists.
 * The queries are for retrieval only: the answer model still sees the
 * question as asked and replies in its language.
 *
 * The call is made only when it can help:
 * - the question is not in English (a free script and word-list check; when
 *   the check is unsure, the call decides and returns English unchanged), or
 * - keyword search came back weak: the best BM25 score is under
 *   WEAK_BM25_SCORE, or
 * - the first answer said its core ask was not in the passages (see answer.ts);
 *   the call then targets that ask.
 */
import { addUsage, ZERO_USAGE, type ModelClient, type ModelUsage } from "./model";

export type LanguageGuess = "en" | "non_en" | "unsure";

/**
 * Below this top BM25 score, retrieval is treated as weak and the question is
 * rewritten. The score separates answerable from unanswerable questions only
 * loosely, and the rewrite call is cheap (a few hundred Haiku tokens), so the
 * threshold leans toward calling. Calibrated on the index as rebuilt on
 * 9 December (with search context and commands) against two replays:
 * - the 9 December regrade: 20 of the 27 questions declined when they should
 *   have been answered score under 10, as do 22 of the 53 graded helpful;
 * - rerun 3: 9 of 15 inappropriate declines, and 36 of 68 helpful answers.
 * So about two thirds of bad declines get a rewrite, at the cost of one small
 * call on about half of all questions.
 */
export const WEAK_BM25_SCORE = 10;

const EN_WORDS = new Set(`the a an is are was were be been do does did how what why when where which who can could should would will
i you we it this that these those my your our to of in on for with from by at as and or not no if then there
use using get set make create need want have has error`.split(/\s+/));

/** Code, URLs and identifiers say nothing about the asker's language. */
function prose(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/\b0x[0-9a-f]+\b/gi, " ")
    .replace(/\b\w*[_:]\w*\b/g, " ");
}

export function guessLanguage(text: string): LanguageGuess {
  const p = prose(text);
  const letters = p.match(/\p{L}/gu) ?? [];
  if (!letters.length) return "en";
  const nonAscii = letters.filter((c) => c.charCodeAt(0) > 127).length;
  if (nonAscii / letters.length > 0.08) return "non_en";
  const words = p.toLowerCase().match(/[a-z']+/g) ?? [];
  // Too short to tell, and short English questions ("gas fees", "PTB") are the common case.
  if (words.length < 4) return "en";
  const english = words.filter((w) => EN_WORDS.has(w)).length;
  return english / words.length >= 0.15 ? "en" : "unsure";
}

export const QUERY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["language", "is_english", "english", "queries"],
  properties: {
    language: { type: "string", description: "ISO 639-1 code of the question's language" },
    is_english: { type: "boolean" },
    english: { type: "string", description: "The question in English. Unchanged when it is already English." },
    queries: {
      type: "array",
      items: { type: "string" },
      description: "2 or 3 short search queries in the documentation's vocabulary",
    },
  },
} as const;

export const QUERY_SYSTEM = `You turn a developer's question about Sui, Walrus, Move, Hashi or their SDKs into search queries for the English documentation.

Return:
- english: the question in English, keeping code, identifiers, package names, commands and error messages exactly as written. If it is already English, return it unchanged.
- queries: 2 or 3 short search queries (a few words each) in the documentation's own vocabulary. Fix typos ("frezeeble" is "freeze"), name the Move, SDK or CLI concepts involved (for example "freeze_object", "store ability", "AdminCap capability pattern", "sponsored transaction gas"), and cover the likely meanings when the question is ambiguous.

Keep what every number and identifier means. Version numbers stay versions, ports stay ports, sizes keep their units, and epochs, shard counts and percentages stay what they are, attached to the same noun as in the question. Never turn one kind of number into another: in Russian "с 22-й на 24-ю" or "Ubuntu 22-м" is about versions 22 and 24 (Ubuntu 22.04 and 24.04), not port 22; "43TB" stays 43 TB. Keep the numbers themselves in english and in the queries.

When the page the question was asked from is given, use it to resolve what the question refers to ("this", "here", an unnamed tool or service).

Do not answer the question or add facts.`;

export interface QueryPrep {
  /** Why the call was made. */
  /** expand: the composed style searches every question several ways (answer.ts). */
  reason: "non_english" | "weak_retrieval" | "core_unanswered" | "expand";
  language: string;
  english: string;
  queries: string[];
  /** Best BM25 score of the original question, when known. */
  topScore: number | null;
  model: string;
  usage: ModelUsage;
}

/**
 * One call: English plus alternative queries. null when the call fails or
 * returns nothing usable; retrieval then uses the original question alone.
 */
export async function prepareQuery(model: ModelClient, question: string, reason: QueryPrep["reason"], topScore: number | null, coreAsk = "", page?: string): Promise<QueryPrep | null> {
  try {
    let user = question.slice(0, 4000);
    // On a retry the answer model has said what the core ask is; the queries should target it.
    if (coreAsk) user += `\n\nThe core ask, which a first search did not answer: ${coreAsk}`;
    if (page) user += `\n\nAsked from the page: ${page.slice(0, 500)}`;
    const res = await model.generate({
      purpose: "translate",
      system: QUERY_SYSTEM,
      user,
      schema: QUERY_SCHEMA as unknown as Record<string, unknown>,
      maxTokens: 1000,
      meta: { question },
    });
    const v = JSON.parse(res.text) as { language?: string; is_english?: boolean; english?: string; queries?: unknown };
    let english = v.is_english || typeof v.english !== "string" || !v.english.trim() ? question : v.english.trim();
    let queries = (Array.isArray(v.queries) ? v.queries : []).filter((q): q is string => typeof q === "string" && !!q.trim()).map((q) => q.trim()).slice(0, 3);
    // A rewrite that changed what a number is (a version read as a port) searches for the wrong thing; drop it.
    if (english !== question && numberDrift(question, english)) english = question;
    queries = queries.filter((q) => !numberDrift(question, q));
    return { reason, language: (v.language || "").toLowerCase(), english, queries, topScore, model: res.model, usage: addUsage(ZERO_USAGE, res.usage) };
  } catch (err) {
    console.warn(`[assistant] query rewrite failed, searching with the original question: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Words that say what kind of thing a number is, in English and in the
 * languages questions arrive in. A rewrite that puts one of these next to a
 * number when the question has no word of that kind changed the number's
 * meaning: "Ubuntu 22-м" (version 22) rewritten as "port 22".
 */
const NUMBER_KINDS: Array<{ en: RegExp; any: RegExp }> = [
  { en: /\bports?\s*:?\s*\d+|\d+\s*\/\s*(tcp|udp)\b/i, any: /\b(ports?|tcp|udp)\b|порт|cổng|端口|porta|puerto|bağlantı noktası|ポート/i },
  { en: /\bepochs?\s+\d+|\d+\s+epochs?\b/i, any: /\bepochs?\b|эпох|kỷ nguyên|纪元|epoka|época|epoca|dönem/i },
  { en: /\d+(\.\d+)?\s*(tb|gb|mb|kb|tib|gib|mib|kib|bytes?)\b/i, any: /\d\s*(tb|gb|mb|kb|tib|gib|mib|kib|bytes?|тб|гб|мб|кб|байт)|\b(bytes?|terabytes?|gigabytes?|megabytes?)\b|байт/i },
  { en: /\bshards?\s+\d+|\d+\s+shards?\b/i, any: /\bshards?\b|шард|分片/i },
];

export function numberDrift(original: string, rewritten: string): boolean {
  return NUMBER_KINDS.some((k) => k.en.test(rewritten) && !k.any.test(original));
}

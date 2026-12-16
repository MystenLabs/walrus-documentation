/**
 * The quality gate: replay real questions Kapa answered, answer them with the
 * assistant, and grade both answers the same way.
 *
 * Fair grading. One grader call per question sees the question, the docs
 * passages relevant to it, and both answers, labelled A and B in an order
 * fixed by the seed so neither side always comes first. The passages are
 * retrieved for the question itself (independently of either answer) plus the
 * passages our answer cited. Neither answer needs verbatim quotes: the grader
 * judges each answer's claims against the passages.
 *
 * The grader also says whether declining was the right response (price
 * speculation, airdrops, someone's wallet, chit-chat, or nothing in the docs),
 * so an appropriate decline counts as correct rather than as a loss.
 *
 * Reported per site: helpfulness (answered the question and supported),
 * harm (answers with unsupported claims), and declines split into appropriate
 * and inappropriate. The first replay's quote-gated accuracy is kept in
 * report.json as `legacy`, for comparison only.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { answer, type AnswerDeps, type AnswerResult } from "./answer";
import { estimateTokens } from "./embed/embedder";
import type { Passage } from "./index/chunk";
import type { Retriever } from "./index/retrieve";
import { QuestionLog, toRecord } from "./log";
import { addUsage, ZERO_USAGE, type ModelClient, type ModelUsage } from "./model";
import type { Checkpoint, ItemUsage } from "./checkpoint";
import { ANSWER_SYSTEM, buildAnswerUser, numberPassages, type Turn } from "./prompt";
import { buildPages, extractUrls, graderMaterial, type Page } from "./pages";
import { SITES, type SiteId } from "./sites";
import { guessLanguage, QUERY_SYSTEM, WEAK_BM25_SCORE } from "./translate";
import { Bm25Retriever } from "./index/retrieve";
import { pageKey } from "./pages";

export interface KapaQuestion {
  site: SiteId;
  question: string;
  answer: string;
  is_uncertain: boolean;
  origin_url: string;
  integration_type: string;
  timestamp: string;
  /**
   * The earlier exchanges of the reader's conversation with Kapa (thread_id), oldest first: their questions and
   * Kapa's answers, as the widget would send them. A follow-up such as "ok" or "but word" means nothing without
   * them, and Kapa answered it with them.
   */
  history?: Turn[];
}

/** Earlier exchanges sent with a replayed follow-up, as the widget's history (server.ts keeps the last 12 turns). */
const REPLAY_HISTORY_EXCHANGES = 6;

function normQuestion(q: string): string {
  return q.toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Every chat question Kapa answered for a site across the saved reports,
 * deduplicated by question text (the latest answer wins). MCP questions are
 * left out: Kapa's export carries no answer for them, so there is nothing to
 * compare against.
 */
export function loadKapaQuestions(reportsDir: string, site: SiteId): KapaQuestion[] {
  if (!existsSync(reportsDir)) return [];
  const byQuestion = new Map<string, KapaQuestion>();
  // Every exchange of every thread, across the reports, to give each question its conversation so far.
  const threads = new Map<string, Map<string, { timestamp: string; question: string; answer: string }>>();
  const threadOf = new Map<KapaQuestion, string>();
  for (const run of readdirSync(reportsDir).sort()) {
    const file = join(reportsDir, run, "data", `${SITES[site].kapaFile}_kapa_raw.json`);
    if (!existsSync(file)) continue;
    let data: { question_answers?: unknown };
    try { data = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
    for (const raw of Array.isArray(data.question_answers) ? data.question_answers : []) {
      const q = raw as Record<string, unknown>;
      const question = typeof q.question === "string" ? q.question.trim() : "";
      const ans = typeof q.answer === "string" ? q.answer.trim() : "";
      if (!question || !ans) continue;
      const item: KapaQuestion = {
        site,
        question,
        answer: ans,
        is_uncertain: !!q.is_uncertain,
        origin_url: typeof q.origin_url === "string" ? q.origin_url : "",
        integration_type: typeof q.integration_type === "string" ? q.integration_type : "",
        timestamp: typeof q.timestamp === "string" ? q.timestamp : "",
      };
      const thread = typeof q.thread_id === "string" ? q.thread_id : "";
      if (thread) {
        if (!threads.has(thread)) threads.set(thread, new Map());
        threads.get(thread)!.set(`${item.timestamp}\u0000${question}`, { timestamp: item.timestamp, question, answer: ans });
        threadOf.set(item, thread);
      }
      const key = normQuestion(question);
      const prev = byQuestion.get(key);
      if (!prev || item.timestamp > prev.timestamp) byQuestion.set(key, item);
    }
  }
  for (const item of byQuestion.values()) {
    const thread = threads.get(threadOf.get(item) ?? "");
    if (!thread) continue;
    const before = [...thread.values()].filter((x) => x.timestamp < item.timestamp).sort((a, b) => a.timestamp.localeCompare(b.timestamp)).slice(-REPLAY_HISTORY_EXCHANGES);
    if (before.length) item.history = before.flatMap((x): Turn[] => [{ role: "user", content: x.question }, { role: "assistant", content: x.answer }]);
  }
  return [...byQuestion.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.question.localeCompare(b.question));
}

/** Deterministic sample: the same seed picks the same questions, so two runs are comparable. */
export function sample<T>(items: T[], n: number, seed = 1): T[] {
  let s = seed >>> 0 || 1;
  const rand = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, n);
}

// ── Grading ──────────────────────────────────────────────────────────────

export type ClaimVerdict = "supported" | "contradicted" | "unverified";
const CLAIM_VERDICTS: ClaimVerdict[] = ["supported", "contradicted", "unverified"];

/** Pages of the question's top results offered to the grader, before the cap. */
const QUESTION_TOP_K = 8;

const ANSWER_GRADE = {
  type: "object",
  additionalProperties: false,
  required: ["declined", "answers_question", "claims", "reason"],
  properties: {
    declined: { type: "boolean" },
    answers_question: { type: "boolean" },
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["claim", "verdict", "page"],
        properties: {
          claim: { type: "string" },
          verdict: { type: "string", enum: CLAIM_VERDICTS },
          page: { type: "string" },
        },
      },
    },
    reason: { type: "string" },
  },
} as const;

export const GRADE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["decline_appropriate", "answer_a", "answer_b"],
  properties: {
    decline_appropriate: { type: "boolean" },
    answer_a: ANSWER_GRADE,
    answer_b: ANSWER_GRADE,
  },
} as const;

export const GRADE_SYSTEM = `You compare two answers to the same question from documentation assistants, using the documentation pages supplied with the question. Grade both answers by exactly the same standard.

The pages are a sample of the documentation, not all of it. An answer may be right and still rest on a page you were not shown, so a claim the pages do not mention is unverified, not wrong.

First decide decline_appropriate: true when declining is the right response to this question. That is the case when the documentation should not answer it (price predictions or investment advice, airdrops, a particular person's account, wallet or funds), or when it is not a question (greetings, "ok", chit-chat). Otherwise false.

Then, for each answer:
- declined: true when the answer says it cannot answer, or that the documentation does not cover the question, and gives no substantive answer. A short polite reply to chit-chat or to an out-of-scope request also counts as declined.
- claims: list the answer's technical claims (names, commands, flags, function signatures, values, limits, behaviour), one short phrase each, at most 12, most important first. Skip conversational sentences and restatements of the question. For each:
  - supported: the pages state it, or it follows directly from what they state.
  - contradicted: the pages state something incompatible (a different name, signature, value or rule, or the opposite behaviour).
  - unverified: the pages do not settle it either way.
  For supported and contradicted claims, give in page the url of the page that decides it; for unverified, leave it empty.
- answers_question: true when the answer addresses what was asked, fully or in part; false when it answers a different question, only restates it, or declines.
- reason: one sentence on what matters most about this answer.

Answers may be in a language other than English; judge their content against the English pages. Do not prefer an answer for being longer, more confident, or better formatted, and do not let one answer's content change how you judge the other.`;

export interface GradedClaim {
  claim: string;
  verdict: ClaimVerdict;
  /** URL of the page that decided a supported or contradicted claim. */
  page?: string;
}

export interface Grade {
  declined: boolean;
  answers_question: boolean;
  claims: GradedClaim[];
  supported: number;
  contradicted: number;
  unverified: number;
  reason: string;
}

export interface QuestionGrade {
  decline_appropriate: boolean;
  kapa: Grade;
  ours: Grade;
  /** Which side was shown as answer A. */
  ours_was: "A" | "B";
}

export function buildGradeUser(siteLabel: string, question: string, a: string, b: string, pages: Page[]): string {
  const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const docs = pages.map((p) => `<page title="${attr(p.title)}" url="${attr(p.url)}">\n${p.text}\n</page>`).join("\n\n");
  return `Site: ${siteLabel}\n\n<pages>\n${docs}\n</pages>\n\n<question>\n${question}\n</question>\n\n<answer_a>\n${a}\n</answer_a>\n\n<answer_b>\n${b}\n</answer_b>`;
}

export function readGrade(v: unknown): Grade {
  const g = (v ?? {}) as { declined?: unknown; answers_question?: unknown; claims?: unknown; reason?: unknown };
  const claims: GradedClaim[] = (Array.isArray(g.claims) ? g.claims : [])
    .map((c) => c as Partial<GradedClaim>)
    .filter((c): c is GradedClaim => typeof c.claim === "string" && CLAIM_VERDICTS.includes(c.verdict as ClaimVerdict))
    .map((c) => ({ claim: c.claim, verdict: c.verdict, page: typeof c.page === "string" ? c.page : "" }));
  const count = (v: ClaimVerdict) => claims.filter((c) => c.verdict === v).length;
  return {
    declined: !!g.declined,
    answers_question: !!g.answers_question,
    claims,
    supported: count("supported"),
    contradicted: count("contradicted"),
    unverified: count("unverified"),
    reason: typeof g.reason === "string" ? g.reason : "",
  };
}

/** Seeded coin flip per question, so a rerun with the same seed shows the grader the same order. */
function oursFirst(seed: number, question: string): boolean {
  let h = seed >>> 0;
  for (let i = 0; i < question.length; i++) h = (Math.imul(h ^ question.charCodeAt(i), 2654435761) >>> 0);
  return (h & 1) === 0;
}

export async function gradePair(
  model: ModelClient,
  siteLabel: string,
  question: string,
  kapaAnswer: string,
  ourAnswer: string,
  pages: Page[],
  seed: number,
): Promise<{ grade: QuestionGrade; usage: ModelUsage }> {
  const first = oursFirst(seed, question);
  const [a, b] = first ? [ourAnswer, kapaAnswer] : [kapaAnswer, ourAnswer];
  const res = await model.generate({
    purpose: "grade",
    system: GRADE_SYSTEM,
    user: buildGradeUser(siteLabel, question, a, b, pages),
    schema: GRADE_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 8000,
    meta: { question, answers: [a, b], passages: pages.map((p, i) => ({ ref: `page${i + 1}`, text: p.text, url: p.url })) },
  });
  let raw: { decline_appropriate?: unknown; answer_a?: unknown; answer_b?: unknown } = {};
  let unreadable = false;
  try { raw = JSON.parse(res.text); } catch { unreadable = true; }
  const ga = readGrade(raw.answer_a);
  const gb = readGrade(raw.answer_b);
  if (unreadable) for (const g of [ga, gb]) g.reason = `grader reply unreadable (stop: ${res.stopReason})`;
  return {
    grade: { decline_appropriate: !!raw.decline_appropriate, ours: first ? ga : gb, kapa: first ? gb : ga, ours_was: first ? "A" : "B" },
    usage: res.usage,
  };
}

export type Outcome = "helpful" | "appropriate_decline" | "unverified" | "inappropriate_decline" | "off_target" | "harmful";

/**
 * What one answer amounted to for the reader.
 * - harmful: at least one claim the pages contradict.
 * - helpful: answers the question, nothing contradicted, at least one claim supported.
 * - unverified: answers the question, nothing contradicted, nothing confirmed either.
 *   Counted against neither side: the pages shown may simply not cover it.
 */
export function outcome(g: Grade, declineAppropriate: boolean): Outcome {
  if (g.declined) return declineAppropriate ? "appropriate_decline" : "inappropriate_decline";
  if (g.contradicted > 0) return "harmful";
  if (!g.answers_question) return "off_target";
  return g.supported > 0 ? "helpful" : "unverified";
}

/** Higher is better. An appropriate decline scores as well as a helpful answer; unverified sits in the middle. */
export function score(o: Outcome): number {
  return { helpful: 3, appropriate_decline: 3, unverified: 2, inappropriate_decline: 1, off_target: 1, harmful: 0 }[o];
}

export function harmful(g: Grade): boolean {
  return g.contradicted > 0;
}

// ── Running ──────────────────────────────────────────────────────────────

export interface Material {
  pages: string[];
  chars: number;
  kapa_links: number;
  kapa_links_in_index: number;
}

export interface ReplayItem {
  site: SiteId;
  question: string;
  origin_url: string;
  /** The reader's earlier exchanges with Kapa that both answers were given with (KapaQuestion.history). */
  history?: Turn[];
  decline_appropriate: boolean;
  ours_shown_as: "A" | "B";
  material: Material;
  kapa: { answer: string; is_uncertain: boolean; grade: Grade; outcome: Outcome };
  ours: {
    id: string;
    answer: string;
    kind: string;
    uncertain: boolean;
    reasons: string[];
    citations: number;
    cited_urls: string[];
    /** The source each [n] marker points at, in order (absent in reports before 11 December 2026). */
    citation_urls?: string[];
    /** Pages our final retrieval returned (after any rewrite), best first. Absent in regrades of older reports. */
    retrieved_pages?: string[];
    /** Why the question was translated or rewritten for search, if it was. */
    query_prep?: string | null;
    /** Answer calls: 2 when the first missed the core ask and the search was rewritten and retried. */
    attempts?: number;
    /** Sections of the asker's page and other sites' passages among the final passages, and whether it was a wallet question. Absent before 10 December. */
    retrieval_context?: { page_passages: number; fallback_passages: number; self_service: boolean };
    grade: Grade;
    outcome: Outcome;
  };
  /** Pages the grader named as deciding a supported or contradicted claim, for either answer. */
  grader_pages: string[];
  /** Whether our retrieval found at least one of those pages. Null when the grader named none or retrieval was not recorded. */
  retrieval_found_grader_page: boolean | null;
  winner: "ours" | "kapa" | "tie";
}

export interface SideSummary {
  /** Answered, nothing contradicted, at least one claim supported. */
  helpful: number;
  /** Helpful or an appropriate decline: the reader got the right response. */
  correct: number;
  /** At least one contradicted claim. */
  harmful: number;
  /** Answered with nothing contradicted and nothing confirmed by the pages shown. Not counted for or against. */
  unverified_answers: number;
  supported_claims: number;
  contradicted_claims: number;
  unverified_claims: number;
  appropriate_declines: number;
  inappropriate_declines: number;
  /** Share flagged uncertain by the answerer itself (Kapa's is_uncertain, our uncertain). */
  flagged_uncertain: number;
  outcomes: Record<Outcome, number>;
}

export interface SiteSummary {
  site: SiteId;
  questions: number;
  available: number;
  should_decline: number;
  ours: SideSummary;
  kapa: SideSummary;
  wins: { ours: number; kapa: number; tie: number };
  /** Share of Kapa's linked pages that are in our index, so the grader could read them. */
  kapa_links_in_index: number;
  /** Questions translated for search, questions rewritten (weak retrieval or a missed core ask), and answers retried. */
  translations: number;
  rewrites: number;
  retries: number;
  /** Of the questions where the grader named a deciding page, the share where our final retrieval had found one. */
  retrieval_found_grader_page: { share: number; of: number };
}

export interface ReplayReport {
  dryRun: boolean;
  /** Set on a regrade: the report whose answers were reused. */
  regradeOf?: string;
  model: string;
  graderModel: string;
  startedAt: string;
  seed: number;
  perSite: number;
  /** Every answered question for each site was run, not a sample of perSite. */
  all?: boolean;
  /** When the run was resumed from its checkpoint, if it was. */
  resumedAt?: string[];
  retrieval: Partial<Record<SiteId, string>>;
  usage: ModelUsage;
  /** Translation and rewrite calls, included in `usage` too. */
  queryPrep: { translations: number; rewrites: number; usage: ModelUsage };
  embeddingQueryTokens: number;
  sites: SiteSummary[];
  skipped: Array<{ site: SiteId; reason: string }>;
  items: ReplayItem[];
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

function summarizeSide(items: ReplayItem[], side: "ours" | "kapa"): SideSummary {
  return summarizeOutcomes(items.map((it) => ({ outcome: it[side].outcome, grade: it[side].grade, uncertain: side === "ours" ? it.ours.uncertain : it.kapa.is_uncertain })));
}

/** One side's summary from its graded answers; shared by the Kapa replay and the written-question grading. */
export function summarizeOutcomes(rows: Array<{ outcome: Outcome; grade: Grade; uncertain: boolean }>): SideSummary {
  const n = Math.max(1, rows.length);
  const outcomes: Record<Outcome, number> = { helpful: 0, appropriate_decline: 0, unverified: 0, inappropriate_decline: 0, off_target: 0, harmful: 0 };
  let sup = 0;
  let con = 0;
  let unv = 0;
  let flagged = 0;
  for (const s of rows) {
    outcomes[s.outcome] += 1;
    sup += s.grade.supported;
    con += s.grade.contradicted;
    unv += s.grade.unverified;
    if (s.uncertain) flagged += 1;
  }
  return {
    helpful: r3(outcomes.helpful / n),
    correct: r3((outcomes.helpful + outcomes.appropriate_decline) / n),
    harmful: r3(outcomes.harmful / n),
    unverified_answers: r3(outcomes.unverified / n),
    supported_claims: sup,
    contradicted_claims: con,
    unverified_claims: unv,
    appropriate_declines: outcomes.appropriate_decline,
    inappropriate_declines: outcomes.inappropriate_decline,
    flagged_uncertain: r3(flagged / n),
    outcomes,
  };
}

function siteSummary(site: SiteId, items: ReplayItem[], available: number): SiteSummary {
  const links = items.reduce((a, x) => a + x.material.kapa_links, 0);
  const inIndex = items.reduce((a, x) => a + x.material.kapa_links_in_index, 0);
  return {
    site,
    questions: items.length,
    available,
    should_decline: items.filter((x) => x.decline_appropriate).length,
    ours: summarizeSide(items, "ours"),
    kapa: summarizeSide(items, "kapa"),
    wins: {
      ours: items.filter((x) => x.winner === "ours").length,
      kapa: items.filter((x) => x.winner === "kapa").length,
      tie: items.filter((x) => x.winner === "tie").length,
    },
    kapa_links_in_index: links ? r3(inIndex / links) : 0,
    translations: items.filter((x) => x.ours.query_prep === "non_english").length,
    rewrites: items.filter((x) => x.ours.query_prep === "weak_retrieval" || x.ours.query_prep === "core_unanswered").length,
    retries: items.filter((x) => x.ours.attempts === 2).length,
    retrieval_found_grader_page: (() => {
      const known = items.filter((x) => x.retrieval_found_grader_page !== null);
      return { share: known.length ? r3(known.filter((x) => x.retrieval_found_grader_page).length / known.length) : 0, of: known.length };
    })(),
  };
}

/**
 * Every indexed page of every site, by page key. One map, not one per site,
 * because answers link across sites: a Sui answer often links the TypeScript
 * SDK docs or docs.wal.app, and those pages are just as good evidence.
 */
export function allPages(passages: Partial<Record<SiteId, Map<string, Passage>>>): Map<string, Page> {
  return buildPages(Object.values(passages).flatMap((byId) => [...(byId?.values() ?? [])]));
}

/** The grader's material for one question: the same pages for both answers. */
export async function materialFor(retriever: Retriever, pages: Map<string, Page>, question: string, ourCitedUrls: string[], kapaAnswer: string) {
  const top = await retriever.search(question, QUESTION_TOP_K);
  return graderMaterial(pages, { ours: ourCitedUrls, kapa: extractUrls(kapaAnswer), question: top.map((h) => h.passage.url) });
}

async function gradeItem(
  deps: { grader: ModelClient; meter?: AnswerDeps["meter"] },
  retriever: Retriever,
  pages: Map<string, Page>,
  base: { site: SiteId; question: string; origin_url: string; history?: Turn[]; kapa: { answer: string; is_uncertain: boolean }; ours: Omit<ReplayItem["ours"], "grade" | "outcome"> },
  seed: number,
): Promise<{ item: ReplayItem; usage: ModelUsage }> {
  const m = await materialFor(retriever, pages, base.question, base.ours.cited_urls, base.kapa.answer);
  const { grade, usage } = await gradePair(deps.grader, SITES[base.site].label, base.question, base.kapa.answer, base.ours.answer, m.pages, seed);
  // Grades count toward the monthly cap too; they are spend like any other.
  deps.meter?.add(usage);
  const ko = outcome(grade.kapa, grade.decline_appropriate);
  const oo = outcome(grade.ours, grade.decline_appropriate);
  const diff = score(oo) - score(ko);
  const graderPages = [...new Set([...grade.ours.claims, ...grade.kapa.claims].filter((c) => c.verdict !== "unverified" && c.page).map((c) => c.page!))];
  const retrievedKeys = new Set((base.ours.retrieved_pages ?? []).map(pageKey));
  const found = !graderPages.length || !base.ours.retrieved_pages ? null : graderPages.some((u) => retrievedKeys.has(pageKey(u)));
  return {
    usage,
    item: {
      site: base.site,
      question: base.question,
      origin_url: base.origin_url,
      ...(base.history?.length ? { history: base.history } : {}),
      decline_appropriate: grade.decline_appropriate,
      ours_shown_as: grade.ours_was,
      material: { pages: m.pages.map((p) => p.url), chars: m.pages.reduce((a, p) => a + p.text.length, 0), kapa_links: m.kapaLinks, kapa_links_in_index: m.kapaLinksInIndex },
      kapa: { ...base.kapa, grade: grade.kapa, outcome: ko },
      ours: { ...base.ours, grade: grade.ours, outcome: oo },
      grader_pages: graderPages,
      retrieval_found_grader_page: found,
      winner: diff > 0 ? "ours" : diff < 0 ? "kapa" : "tie",
    },
  };
}

export interface ReplayDeps {
  retrievers: Partial<Record<SiteId, Retriever>>;
  /** Index passages by id, per site, from which the grader's pages are built. */
  passages: Partial<Record<SiteId, Map<string, Passage>>>;
  retrieval?: Partial<Record<SiteId, string>>;
  /** BM25 per site, for judging weak retrieval. */
  lexical?: Partial<Record<SiteId, Bm25Retriever>>;
  /** Other sites' pages per site, searched when retrieval is weak (src/sites.ts `fallback`). */
  fallbacks?: Partial<Record<SiteId, Retriever>>;
  /** Supplementary sources per site (blogs, course, READMEs), added to the docs passages. */
  supplementary?: Partial<Record<SiteId, Retriever>>;
  model: ModelClient;
  grader: ModelClient;
  answerDeps: Omit<AnswerDeps, "retriever" | "model">;
  log?: QuestionLog;
  onProgress?: (msg: string) => void;
  /** Query-embedding tokens spent so far; read before and after each item for its share. */
  embeddingTokens?: () => number;
  /** Finished items are appended here as they finish, and items already in it are reused. */
  checkpoint?: Checkpoint<ReplayItem>;
}

export function emptyReport(deps: { model: ModelClient | string; grader: ModelClient; retrieval?: Partial<Record<SiteId, string>> }, opts: { perSite: number; seed: number; dryRun: boolean; all?: boolean }): ReplayReport {
  return {
    dryRun: opts.dryRun,
    ...(opts.all ? { all: true } : {}),
    model: typeof deps.model === "string" ? deps.model : deps.model.model,
    graderModel: deps.grader.model,
    startedAt: new Date().toISOString(),
    seed: opts.seed,
    perSite: opts.perSite,
    retrieval: deps.retrieval ?? {},
    usage: ZERO_USAGE,
    queryPrep: { translations: 0, rewrites: 0, usage: ZERO_USAGE },
    embeddingQueryTokens: 0,
    sites: [],
    skipped: [],
    items: [],
  };
}

/** A dropped connection or an overloaded API mid-replay (on 9 December 2026 an undici
 * "terminated" ended an hour-long run at question 6) is retried, up to three times with
 * backoff; any other error still ends the run. */
export function isTransient(e: unknown): boolean {
  const err = e as { message?: string; status?: number; cause?: { code?: string } } | undefined;
  const msg = String(err?.message ?? e ?? "");
  const status = err?.status;
  if ((err as { name?: string })?.name === "ModelTimeoutError" || (err as { code?: string })?.code === "ETIMEDOUT") return true;
  if (status === 429 || status === 529 || (typeof status === "number" && status >= 500)) return true;
  return /terminated|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up|fetch failed|overloaded|network|timed out/i.test(msg)
    || /ECONNRESET|ETIMEDOUT|UND_ERR/.test(String(err?.cause?.code ?? ""));
}

export async function withRetry<T>(fn: () => Promise<T>, onRetry?: (attempt: number, e: unknown) => void, tries = 3, baseMs = 2000): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await fn(); } catch (e) {
      if (attempt > tries || !isTransient(e)) throw e;
      onRetry?.(attempt, e);
      await new Promise((r) => setTimeout(r, baseMs * 2 ** (attempt - 1)));
    }
  }
}

export function zeroItemUsage(): ItemUsage {
  return { usage: ZERO_USAGE, queryPrep: { translations: 0, rewrites: 0, usage: ZERO_USAGE }, embeddingTokens: 0 };
}

/** Add one item's usage to a report's totals. */
export function addItemUsage(report: Pick<ReplayReport, "usage" | "queryPrep" | "embeddingQueryTokens">, u: ItemUsage): void {
  report.usage = addUsage(report.usage, u.usage);
  report.queryPrep.translations += u.queryPrep.translations;
  report.queryPrep.rewrites += u.queryPrep.rewrites;
  report.queryPrep.usage = addUsage(report.queryPrep.usage, u.queryPrep.usage);
  report.embeddingQueryTokens += u.embeddingTokens;
}

/** Run one item with its own usage counter, checkpoint it, and add it to the report; or reuse it from the checkpoint. */
export async function runItem<T>(
  report: Pick<ReplayReport, "usage" | "queryPrep" | "embeddingQueryTokens">,
  checkpoint: Checkpoint<T> | undefined,
  site: string,
  question: string,
  embeddingTokens: (() => number) | undefined,
  run: (acc: ItemUsage) => Promise<T>,
): Promise<T> {
  const done = checkpoint?.take(site, question);
  if (done) {
    addItemUsage(report, done.usage);
    return done.item;
  }
  const acc = zeroItemUsage();
  const emb0 = embeddingTokens?.() ?? 0;
  const item = await run(acc);
  acc.embeddingTokens = (embeddingTokens?.() ?? 0) - emb0;
  checkpoint?.append(site, question, item, acc);
  addItemUsage(report, acc);
  return item;
}

/** The questions a run takes from a site: all of them with --all, else a seeded sample of perSite. */
export function pick<T>(items: T[], opts: { perSite: number; seed: number; all?: boolean }): T[] {
  return opts.all ? [...items] : sample(items, opts.perSite, opts.seed);
}

export type OursBase = Omit<ReplayItem["ours"], "grade" | "outcome">;

/**
 * Answer one question as the replay does (retried on a dropped connection),
 * add its usage to the report, log it with channel `replay`, and return what
 * the grader and the report need.
 */
export async function answerForReplay(
  deps: Omit<ReplayDeps, "checkpoint">,
  report: Pick<ReplayReport, "usage" | "queryPrep">,
  site: SiteId,
  retriever: Retriever,
  question: string,
  page: string,
  retryNote?: (n: number, e: unknown) => void,
  history?: Turn[],
): Promise<OursBase> {
  const ours: AnswerResult = await withRetry(() => answer({ question, site, page: page || undefined, history }, { ...deps.answerDeps, retriever, model: deps.model, lexical: deps.lexical?.[site], fallback: deps.fallbacks?.[site], supplementary: deps.supplementary?.[site] }), retryNote);
  report.usage = addUsage(report.usage, ours.usage);
  if (ours.queryPrep) {
    if (ours.queryPrep.reason === "non_english") report.queryPrep.translations += 1;
    // weak_retrieval and core_unanswered are both rewrites.
    else report.queryPrep.rewrites += 1;
    report.queryPrep.usage = addUsage(report.queryPrep.usage, ours.queryPrep.usage);
    report.usage = addUsage(report.usage, ours.queryPrep.usage);
  }
  await deps.log?.append(toRecord({ site, channel: "replay", question, page, result: ours }));
  return {
    id: ours.id,
    answer: ours.answer,
    kind: ours.kind,
    uncertain: ours.uncertain,
    reasons: ours.reasons,
    citations: ours.citations.length,
    cited_urls: [...new Set(ours.citations.map((c) => c.url))],
    // One per [n] marker, in order, as the widget lists them: two quotes from one page are two entries.
    citation_urls: ours.citations.map((c) => c.url),
    retrieved_pages: [...new Set(ours.retrieved.map((x) => x.url.split("#")[0]))],
    query_prep: ours.queryPrep?.reason ?? null,
    attempts: ours.attempts,
    retrieval_context: { page_passages: ours.context.pagePassages, fallback_passages: ours.context.fallbackPassages, self_service: ours.context.selfService },
  };
}

export async function runReplay(
  questions: Partial<Record<SiteId, KapaQuestion[]>>,
  deps: ReplayDeps,
  opts: { perSite: number; seed: number; dryRun: boolean; all?: boolean },
): Promise<ReplayReport> {
  const report = emptyReport(deps, opts);
  const pages = allPages(deps.passages);
  for (const site of Object.keys(questions) as SiteId[]) {
    const all = questions[site] ?? [];
    const retriever = deps.retrievers[site];
    if (!retriever) {
      report.skipped.push({ site, reason: "no local index for this site" });
      continue;
    }
    if (!all.length) {
      report.skipped.push({ site, reason: "no Kapa questions with answers in the saved reports" });
      continue;
    }
    const picked = pick(all, opts);
    const items: ReplayItem[] = [];
    const cp = deps.checkpoint;
    if (cp) {
      const doneHere = picked.length - cp.pending(picked, () => site, (q) => q.question).length;
      if (doneHere) deps.onProgress?.(`${site}: ${doneHere} of ${picked.length} already done (from the checkpoint)`);
    }
    for (const [i, q] of picked.entries()) {
      const item = await runItem(report, cp, site, q.question, deps.embeddingTokens, async (acc) => {
        deps.onProgress?.(`${site} ${i + 1}/${picked.length}: ${q.question.slice(0, 70)}`);
        const retryNote = (n: number, e: unknown) => deps.onProgress?.(`  retry ${n} after: ${String((e as Error)?.message ?? e).slice(0, 80)}`);
        // The page Kapa logged the question from, as the widget will send it.
        const ours = await answerForReplay(deps, acc, site, retriever, q.question, q.origin_url, retryNote, q.history);
        const { item, usage } = await withRetry(() => gradeItem({ grader: deps.grader, meter: deps.answerDeps.meter }, retriever, pages, {
          site,
          question: q.question,
          origin_url: q.origin_url,
          history: q.history,
          kapa: { answer: q.answer, is_uncertain: q.is_uncertain },
          ours,
        }, opts.seed), retryNote);
        acc.usage = addUsage(acc.usage, usage);
        return item;
      });
      items.push(item);
    }
    report.items.push(...items);
    report.sites.push(siteSummary(site, items, all.length));
  }
  return report;
}

// ── Regrading ────────────────────────────────────────────────────────────

/** An item from an older report: only the question, both answers and our citations are reused. */
interface OldItem {
  site: SiteId;
  question: string;
  origin_url?: string;
  kapa: { answer: string; is_uncertain: boolean };
  ours: { id: string; answer: string; kind?: string; uncertain: boolean; reasons?: string[]; citations?: number; cited_urls?: string[] };
}

export interface OldReport {
  model: string;
  seed: number;
  perSite: number;
  retrieval?: Partial<Record<SiteId, string>>;
  sites: Array<{ site: SiteId; available: number }>;
  skipped?: Array<{ site: SiteId; reason: string }>;
  items: OldItem[];
}

/**
 * Our citations for an older report's answers. Reports before 9 December did
 * not keep them; the question log did, under the same id.
 */
export function citedUrlsFromLog(log: QuestionLog): Map<string, string[]> {
  return new Map(log.readAll().map((r) => [r.id, [...new Set(r.citations.map((c) => c.url))]]));
}

export interface RegradeDeps {
  retrievers: Partial<Record<SiteId, Retriever>>;
  passages: Partial<Record<SiteId, Map<string, Passage>>>;
  grader: ModelClient;
  citedUrls: Map<string, string[]>;
  meter?: AnswerDeps["meter"];
  onProgress?: (msg: string) => void;
  checkpoint?: Checkpoint<ReplayItem>;
}

function baseOf(it: OldItem, cited: Map<string, string[]>) {
  return {
    site: it.site,
    question: it.question,
    origin_url: it.origin_url ?? "",
    kapa: { answer: it.kapa.answer, is_uncertain: !!it.kapa.is_uncertain },
    ours: {
      id: it.ours.id,
      answer: it.ours.answer,
      kind: it.ours.kind ?? "",
      uncertain: !!it.ours.uncertain,
      reasons: it.ours.reasons ?? [],
      citations: it.ours.citations ?? 0,
      cited_urls: it.ours.cited_urls ?? cited.get(it.ours.id) ?? [],
    },
  };
}

/** Grade the saved answers of an older report again, with the current grader. No answer calls. */
export async function runRegrade(old: OldReport, oldPath: string, deps: RegradeDeps, opts: { dryRun: boolean }): Promise<ReplayReport> {
  const report = emptyReport({ model: old.model, grader: deps.grader, retrieval: old.retrieval }, { perSite: old.perSite, seed: old.seed, dryRun: opts.dryRun });
  report.regradeOf = oldPath;
  report.skipped = old.skipped ?? [];
  const pages = allPages(deps.passages);
  for (const { site, available } of old.sites) {
    const retriever = deps.retrievers[site];
    const olds = old.items.filter((x) => x.site === site);
    if (!retriever) {
      report.skipped.push({ site, reason: "no local index for this site" });
      continue;
    }
    const items: ReplayItem[] = [];
    for (const [i, it] of olds.entries()) {
      const item = await runItem(report, deps.checkpoint, site, it.question, undefined, async (acc) => {
        deps.onProgress?.(`${site} ${i + 1}/${olds.length}: ${it.question.slice(0, 70)}`);
        const retryNote = (n: number, e: unknown) => deps.onProgress?.(`  retry ${n} after: ${String((e as Error)?.message ?? e).slice(0, 80)}`);
        const { item, usage } = await withRetry(() => gradeItem({ grader: deps.grader, meter: deps.meter }, retriever, pages, baseOf(it, deps.citedUrls), old.seed), retryNote);
        acc.usage = addUsage(acc.usage, usage);
        return item;
      });
      items.push(item);
    }
    report.items.push(...items);
    report.sites.push(siteSummary(site, items, available));
  }
  return report;
}

// ── Reporting ────────────────────────────────────────────────────────────

const pct = (x: number) => `${Math.round(x * 100)}%`;

export const GRADING_NOTE =
  "Grading: one call per question grades both answers, shown as A and B in a seeded order, against the same material: up to 5 whole docs pages " +
  "(about 40,000 characters), chosen from each answer's linked pages that are in our index and the question's own top results. " +
  "Each claim is supported, contradicted, or unverified (the pages shown do not settle it). " +
  "Helpful: answers the question, no contradicted claim, at least one supported. Harmful: at least one contradicted claim. " +
  "Unverified answers (nothing contradicted, nothing confirmed) count for neither side. Correct: helpful, or an appropriate decline. " +
  "Translated / rewritten / retried: questions sent through the query call because they were not in English, or because keyword search came back weak or the first answer missed the core ask; and answers retried after such a rewrite. " +
  "Retrieval found a grader page: of the questions where the grader named a page deciding a claim (for either answer), the share where our final retrieval had returned that page.";

export const REGRADE_NOTE =
  "What changed from the earlier grading: the grader read 12 to 18 retrieved passages, all found by our retrieval, and marked any claim it could not find there as unsupported, " +
  "which counted as harmful. That penalised answers sourced from pages our retrieval did not surface, which is most of Kapa's. " +
  "Now the grader reads whole pages, including the pages Kapa's answer links to when they are in our index, a claim it cannot check is unverified rather than unsupported, " +
  "and only a contradicted claim counts as harmful. The answers themselves are unchanged: this is a regrade of the saved report.";

export function summaryMarkdown(r: ReplayReport): string {
  const lines = [
    `# Docs assistant ${r.regradeOf ? "regrade" : "replay"}${r.dryRun ? " (dry run, stub model: numbers are not meaningful)" : ""}`,
    "",
    r.regradeOf
      ? `Regrade ${r.startedAt} of ${r.regradeOf}. Answers from ${r.model} reused; grader ${r.graderModel}. Seed ${r.seed}.`
      : `Run ${r.startedAt}. Answer model ${r.model}, grader ${r.graderModel}. ${r.all ? "Every answered Kapa question for each site" : `Up to ${r.perSite} questions a site`}, seed ${r.seed}.`,
    `Model tokens: ${r.usage.input_tokens} input, ${r.usage.output_tokens} output, ${r.usage.cache_read_input_tokens} cache reads, ${r.usage.cache_creation_input_tokens} cache writes.` +
      (r.regradeOf ? "" : ` Query translation and rewriting: ${r.queryPrep.translations} translated, ${r.queryPrep.rewrites} rewritten, ${r.queryPrep.usage.input_tokens} input and ${r.queryPrep.usage.output_tokens} output tokens. Query embedding tokens: ${r.embeddingQueryTokens}.`),
    "",
    "Retrieval: " + Object.entries(r.retrieval).map(([s, m]) => `${s} ${m}`).join("; ") + ".",
    "",
    GRADING_NOTE,
    ...(r.regradeOf ? ["", REGRADE_NOTE] : []),
    "",
    "| Site | Questions | Should decline | Helpful (ours / Kapa) | Correct | Harmful | Unverified answers | Claims supported / contradicted / unverified (ours; Kapa) | Declines, appropriate / not (ours; Kapa) | Kapa links in index | Translated / rewritten / retried | Retrieval found a grader page | Wins (ours / Kapa / tie) |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const s of r.sites) {
    const c = (x: SideSummary) => `${x.supported_claims} / ${x.contradicted_claims} / ${x.unverified_claims}`;
    lines.push(
      `| ${SITES[s.site].label} | ${s.questions} of ${s.available} | ${s.should_decline} | ${pct(s.ours.helpful)} / ${pct(s.kapa.helpful)} | ${pct(s.ours.correct)} / ${pct(s.kapa.correct)} | ${pct(s.ours.harmful)} / ${pct(s.kapa.harmful)} | ${pct(s.ours.unverified_answers)} / ${pct(s.kapa.unverified_answers)} | ${c(s.ours)}; ${c(s.kapa)} | ${s.ours.appropriate_declines} / ${s.ours.inappropriate_declines}; ${s.kapa.appropriate_declines} / ${s.kapa.inappropriate_declines} | ${pct(s.kapa_links_in_index)} | ${s.translations} / ${s.rewrites} / ${s.retries} | ${s.retrieval_found_grader_page.of ? `${pct(s.retrieval_found_grader_page.share)} of ${s.retrieval_found_grader_page.of}` : "n/a"} | ${s.wins.ours} / ${s.wins.kapa} / ${s.wins.tie} |`,
    );
  }
  for (const s of r.skipped) lines.push("", `Not run for ${SITES[s.site].label}: ${s.reason}.`);
  for (const s of r.sites) {
    const items = r.items.filter((x) => x.site === s.site);
    const show = (who: "ours" | "kapa", title: string) => {
      const won = items.filter((x) => x.winner === who).slice(0, 5);
      if (!won.length) return;
      lines.push("", `### ${SITES[s.site].label}: ${title}`, "");
      for (const x of won) lines.push(`- ${x.question.replace(/\s+/g, " ").slice(0, 140)} (ours: ${x.ours.outcome}, Kapa: ${x.kapa.outcome})`);
    };
    show("ours", "where the assistant did better");
    show("kapa", "where Kapa did better");
  }
  return lines.join("\n") + "\n";
}

export function writeReport(outDir: string, r: ReplayReport): { json: string; md: string } {
  mkdirSync(outDir, { recursive: true });
  const json = join(outDir, "report.json");
  const md = join(outDir, "summary.md");
  writeFileSync(json, JSON.stringify(r, null, 2));
  writeFileSync(md, summaryMarkdown(r));
  return { json, md };
}

// ── Cost estimate ────────────────────────────────────────────────────────

/**
 * The assumptions behind the estimates. Stated, not hidden: an estimate is
 * only as good as these, and each real run's report has the measured usage to
 * replace them with.
 */
export const ESTIMATE = {
  /**
   * Characters per token. Measured on the 8 December 2026 real replay: the
   * 110 answer prompts came to 1,389,943 characters and 535,137 input tokens,
   * 2.6 characters a token (docs prose with a lot of code and Markdown).
   */
  charsPerToken: 2.6,
  /** Answer call output, thinking included. The 8 December run averaged 488; partial answers with links run longer. */
  answerOutputTokens: 800,
  /** Grader call output: both answers' claims listed with verdicts, plus thinking. */
  gradeOutputTokens: 1200,
  /** Written-question grader output: one answer's claims and the must-cover marks, plus thinking. */
  writtenGradeOutputTokens: 700,
  /** Our answer's length, for sizing the grading call in a fresh run. */
  ourAnswerChars: 1500,
  /**
   * Of the questions answered without a rewrite, the share whose first answer
   * misses the core ask and so gets a rewrite and a second answer call. In
   * rerun 4, 25 of the 34 such answers were partial or not_covered; the
   * core-ask prompt should turn many partials into answers, so this assumes
   * about half.
   */
  retryShare: 0.5,
  /** Query call output: the English question, 2 or 3 queries, a little JSON. Haiku 4.5 does not think unless asked. */
  queryPrepOutputTokens: 80,
};

export interface CostEstimate {
  questions: number;
  calls: number;
  inputTokens: number;
  outputTokens: number;
  /** Questions sent to the query call (translation or weak-retrieval rewrite), and its tokens (included in the totals). */
  queryPrep: { translations: number; rewrites: number; inputTokens: number; outputTokens: number };
  /** Expected retries (a rewrite and a second answer call each), at ESTIMATE.retryShare of eligible questions. */
  retries: number;
  /** Query embeddings: one per question. Zero when retrieval is BM25 only. */
  embeddingQueryTokens: number;
  perSite: Array<{ site: SiteId; questions: number; inputTokens: number; outputTokens: number; embeddingQueryTokens: number }>;
}

export const tok = (chars: number) => Math.ceil(chars / ESTIMATE.charsPerToken);

/** Tokens of the query call for one question. Output is the English question (about as long as the original when translated) plus the queries. */
export function queryPrepTokens(question: string, translated: boolean): { input: number; output: number } {
  const q = Math.min(question.length, 4000);
  return { input: tok(QUERY_SYSTEM.length + q) + 20, output: ESTIMATE.queryPrepOutputTokens + (translated ? tok(q) : 0) };
}

/** Why a question would go through the query call, from the free checks alone. */
export function queryPrepReason(question: string, lexical: Bm25Retriever | undefined, weakScore = WEAK_BM25_SCORE): "non_english" | "weak_retrieval" | null {
  if (guessLanguage(question) !== "en") return "non_english";
  const top = lexical?.search(question, 1)[0]?.score ?? 0;
  return lexical && top < weakScore ? "weak_retrieval" : null;
}

/**
 * Size the answer side of one question: the query call when the free checks
 * say it will be made, the answer call with the passages local retrieval
 * finds, and the expected share of a retry. Adds calls, query-call tokens and
 * retries to `est`; returns this question's tokens and the hits.
 */
export async function estimateAnswer(
  est: Pick<CostEstimate, "calls" | "queryPrep" | "retries">,
  site: SiteId,
  retriever: Retriever,
  question: string,
  opts: { topK: number; embeddings: boolean; translate: boolean; lexical?: Partial<Record<SiteId, Bm25Retriever>> },
): Promise<{ input: number; output: number; embed: number; hits: Awaited<ReturnType<Retriever["search"]>> }> {
  let input = 0;
  let output = 0;
  let embed = 0;
  const why = opts.translate ? queryPrepReason(question, opts.lexical?.[site]) : null;
  if (why) {
    const t = queryPrepTokens(question, why === "non_english");
    if (why === "non_english") est.queryPrep.translations += 1;
    else est.queryPrep.rewrites += 1;
    est.queryPrep.inputTokens += t.input;
    est.queryPrep.outputTokens += t.output;
    input += t.input;
    output += t.output;
    est.calls += 1;
    // Each extra query is one more retrieval: free with BM25, one query embedding each with Voyage.
    if (opts.embeddings) embed += 3 * 10;
  }
  const hits = await retriever.search(question, opts.topK);
  if (opts.embeddings) embed += estimateTokens(question, ESTIMATE.charsPerToken);
  if (hits.length) {
    const answerIn = tok(ANSWER_SYSTEM.length + buildAnswerUser(SITES[site].label, question, numberPassages(hits.map((h) => h.passage))).length);
    input += answerIn;
    output += ESTIMATE.answerOutputTokens;
    est.calls += 1;
    // A question with no rewrite yet may miss its core ask and be retried:
    // one rewrite call and a second answer call, counted at the expected share.
    if (!why && opts.translate) {
      const t = queryPrepTokens(question, false);
      input += ESTIMATE.retryShare * (answerIn + t.input);
      output += ESTIMATE.retryShare * (ESTIMATE.answerOutputTokens + t.output);
      est.retries += ESTIMATE.retryShare;
    }
  }
  return { input, output, embed, hits };
}

/** Size every call a fresh replay would make, from the real prompts (retrieval is local; no paid embedder is used here). */
export async function estimateCost(
  questions: Partial<Record<SiteId, KapaQuestion[]>>,
  retrievers: Partial<Record<SiteId, Retriever>>,
  passages: Partial<Record<SiteId, Map<string, Passage>>>,
  opts: { perSite: number; seed: number; all?: boolean; topK: number; embeddings: boolean; translate: boolean; lexical?: Partial<Record<SiteId, Bm25Retriever>> },
): Promise<CostEstimate> {
  const est: CostEstimate = { questions: 0, calls: 0, inputTokens: 0, outputTokens: 0, queryPrep: { translations: 0, rewrites: 0, inputTokens: 0, outputTokens: 0 }, retries: 0, embeddingQueryTokens: 0, perSite: [] };
  const pages = allPages(passages);
  for (const site of Object.keys(questions) as SiteId[]) {
    const retriever = retrievers[site];
    const all = questions[site] ?? [];
    if (!retriever || !all.length) continue;
    const label = SITES[site].label;
    let input = 0;
    let output = 0;
    let embed = 0;
    const picked = pick(all, opts);
    for (const q of picked) {
      const a = await estimateAnswer(est, site, retriever, q.question, opts);
      input += a.input;
      output += a.output;
      embed += a.embed;
      const hits = a.hits;
      const m = await materialFor(retriever, pages, q.question, hits.slice(0, 2).map((h) => h.passage.url), q.answer);
      input += tok(GRADE_SYSTEM.length + buildGradeUser(label, q.question, q.answer, "x".repeat(ESTIMATE.ourAnswerChars), m.pages).length);
      output += ESTIMATE.gradeOutputTokens;
      est.calls += 1;
    }
    est.questions += picked.length;
    input = Math.round(input);
    output = Math.round(output);
    est.inputTokens += input;
    est.outputTokens += output;
    est.embeddingQueryTokens += embed;
    est.perSite.push({ site, questions: picked.length, inputTokens: input, outputTokens: output, embeddingQueryTokens: embed });
  }
  est.calls += Math.round(est.retries * 2);
  est.retries = Math.round(est.retries);
  return est;
}

/** Size a regrade: one grading call per saved item, with the material it would get. */
export async function estimateRegrade(
  old: OldReport,
  retrievers: Partial<Record<SiteId, Retriever>>,
  passages: Partial<Record<SiteId, Map<string, Passage>>>,
  citedUrls: Map<string, string[]>,
): Promise<CostEstimate & { avgMaterialChars: number }> {
  const est = { questions: 0, calls: 0, inputTokens: 0, outputTokens: 0, queryPrep: { translations: 0, rewrites: 0, inputTokens: 0, outputTokens: 0 }, retries: 0, embeddingQueryTokens: 0, perSite: [] as CostEstimate["perSite"], avgMaterialChars: 0 };
  const pages = allPages(passages);
  let chars = 0;
  for (const { site } of old.sites) {
    const retriever = retrievers[site];
    if (!retriever) continue;
    let input = 0;
    let output = 0;
    const items = old.items.filter((x) => x.site === site);
    for (const it of items) {
      const b = baseOf(it, citedUrls);
      const m = await materialFor(retriever, pages, b.question, b.ours.cited_urls, b.kapa.answer);
      chars += m.pages.reduce((a, p) => a + p.text.length, 0);
      input += tok(GRADE_SYSTEM.length + buildGradeUser(SITES[site].label, b.question, b.kapa.answer, b.ours.answer, m.pages).length);
      output += ESTIMATE.gradeOutputTokens;
    }
    est.questions += items.length;
    est.calls += items.length;
    est.inputTokens += input;
    est.outputTokens += output;
    est.perSite.push({ site, questions: items.length, inputTokens: input, outputTokens: output, embeddingQueryTokens: 0 });
  }
  est.avgMaterialChars = est.questions ? Math.round(chars / est.questions) : 0;
  return est;
}

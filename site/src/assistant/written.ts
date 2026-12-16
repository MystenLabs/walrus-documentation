/**
 * Written test questions: a quality check for sites with little or no Kapa
 * history (Hashi has 19 answered Kapa questions; the SDK site has none).
 *
 * A written set is a JSONL file, one question a line:
 *
 *   { "id": "hashi-dep-01", "site": "hashi", "topic": "deposit", "language": "en",
 *     "expected_kind": "answer" | "partial" | "decline",
 *     "question": "...",
 *     "must_cover": [{ "fact": "...", "url": "<docs page>", "quote": "<verbatim from that page>" }] }
 *
 * `site` defaults to the file's name (evals/hashi.jsonl is Hashi). `page`
 * (the URL the question is asked from) is optional. `must_cover` lists the
 * 1 to 3 facts a correct answer must include, each with the page and the
 * verbatim sentence it comes from, so every grade can be checked by hand; it
 * is empty for questions that should be declined.
 *
 * There is no second answer to compare with, so each question is graded on
 * its own: one grader call sees the question, our answer, the expected facts
 * and the same kind of whole-page material as the Kapa replay (the expected
 * facts' pages first, then our cited pages and the question's own top
 * results). The grader lists and checks our claims exactly as in the replay
 * and says which expected facts the answer states. Helpful, correct, harmful
 * and unverified mean what they mean in the replay; declining is appropriate
 * exactly when the set says `decline`.
 */
import { readFileSync } from "node:fs";
import { basename, extname } from "node:path";
import type { Passage } from "./index/chunk";
import type { Bm25Retriever, Retriever } from "./index/retrieve";
import { addUsage, type ModelClient, type ModelUsage } from "./model";
import { pageKey, pickPages, type Page } from "./pages";
import {
  allPages, answerForReplay, emptyReport, ESTIMATE, estimateAnswer, outcome, readGrade, runItem, summarizeOutcomes, tok, withRetry,
  type CostEstimate, type Grade, type OursBase, type Outcome, type ReplayDeps, type ReplayReport, type SideSummary,
} from "./replay";
import { isSiteId, SITES, type SiteId } from "./sites";
import type { Checkpoint } from "./checkpoint";

export type ExpectedKind = "answer" | "partial" | "decline";
const EXPECTED_KINDS: ExpectedKind[] = ["answer", "partial", "decline"];

export interface MustCover {
  fact: string;
  url: string;
  quote: string;
}

export interface WrittenQuestion {
  id: string;
  site: SiteId;
  topic: string;
  language: string;
  expected_kind: ExpectedKind;
  question: string;
  page?: string;
  must_cover: MustCover[];
}

/** Read and check a written set. Throws with the line number on the first malformed line. */
export function loadWritten(path: string): WrittenQuestion[] {
  const stem = basename(path, extname(path));
  const out: WrittenQuestion[] = [];
  const ids = new Set<string>();
  readFileSync(path, "utf8").split("\n").forEach((line, i) => {
    if (!line.trim() || line.trim().startsWith("//")) return;
    const where = `${path}:${i + 1}`;
    let raw: Record<string, unknown>;
    try { raw = JSON.parse(line); } catch { throw new Error(`${where}: not JSON`); }
    const site = raw.site ?? stem;
    const str = (k: string) => (typeof raw[k] === "string" && (raw[k] as string).trim() ? (raw[k] as string) : undefined);
    if (!isSiteId(String(site))) throw new Error(`${where}: unknown site ${String(site)} (set "site" or name the file after a site)`);
    const id = str("id");
    const question = str("question");
    const kind = raw.expected_kind as ExpectedKind;
    if (!id || !question) throw new Error(`${where}: id and question are required`);
    if (ids.has(id)) throw new Error(`${where}: duplicate id ${id}`);
    if (!EXPECTED_KINDS.includes(kind)) throw new Error(`${where}: expected_kind must be answer, partial or decline`);
    const mc = Array.isArray(raw.must_cover) ? raw.must_cover : [];
    const must_cover = mc.map((m, j) => {
      const f = m as Partial<MustCover>;
      if (typeof f.fact !== "string" || typeof f.url !== "string" || typeof f.quote !== "string" || !f.quote.trim()) throw new Error(`${where}: must_cover[${j}] needs fact, url and quote`);
      return { fact: f.fact, url: f.url, quote: f.quote };
    });
    if (kind !== "decline" && !must_cover.length) throw new Error(`${where}: an ${kind} question needs at least one must_cover fact`);
    if (must_cover.length > 3) throw new Error(`${where}: at most 3 must_cover facts`);
    ids.add(id);
    out.push({ id, site: site as SiteId, topic: str("topic") ?? "", language: str("language") ?? "", expected_kind: kind, question, page: str("page"), must_cover });
  });
  return out;
}

/** Text as a reader sees it, for comparing a quote with a page: no Markdown link syntax, code ticks, emphasis or list markers; whitespace and case folded. */
export function quoteNorm(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`/g, "")
    .replace(/\*\*|__/g, "")
    .replace(/^\s*(?:[-*>]|\d+\.)\s+/gm, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Must-cover quotes that are not on their page in the current index (or whose page is not indexed). Free: no model call. */
export function checkQuotes(items: WrittenQuestion[], pages: Map<string, Page>): Array<{ id: string; url: string; problem: "page not indexed" | "quote not on page" }> {
  const out: Array<{ id: string; url: string; problem: "page not indexed" | "quote not on page" }> = [];
  const normed = new Map<string, string>();
  for (const it of items) {
    for (const m of it.must_cover) {
      const key = pageKey(m.url);
      const page = pages.get(key);
      if (!page) { out.push({ id: it.id, url: m.url, problem: "page not indexed" }); continue; }
      if (!normed.has(key)) normed.set(key, quoteNorm(page.text));
      if (!normed.get(key)!.includes(quoteNorm(m.quote))) out.push({ id: it.id, url: m.url, problem: "quote not on page" });
    }
  }
  return out;
}

// ── Grading ──────────────────────────────────────────────────────────────

export const WRITTEN_GRADE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["declined", "answers_question", "claims", "must_cover", "reason"],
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
          verdict: { type: "string", enum: ["supported", "contradicted", "unverified"] },
          page: { type: "string" },
        },
      },
    },
    must_cover: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["item", "covered"],
        properties: { item: { type: "integer" }, covered: { type: "boolean" } },
      },
    },
    reason: { type: "string" },
  },
} as const;

export const WRITTEN_GRADE_SYSTEM = `You grade one answer from a documentation assistant, using the documentation pages supplied with the question and a short list of expected facts that a correct answer must include. Each expected fact is quoted from the documentation, with its page.

The pages are a sample of the documentation, not all of it. An answer may be right and still rest on a page you were not shown, so a claim the pages do not mention is unverified, not wrong. The expected facts' quotes count as part of the pages.

For the answer:
- declined: true when the answer says it cannot answer, or that the documentation does not cover the question, and gives no substantive answer. A short polite reply to chit-chat or to an out-of-scope request also counts as declined.
- claims: list the answer's technical claims (names, commands, flags, function signatures, values, limits, behaviour), one short phrase each, at most 12, most important first. Skip conversational sentences and restatements of the question. For each:
  - supported: the pages state it, or it follows directly from what they state.
  - contradicted: the pages state something incompatible (a different name, signature, value or rule, or the opposite behaviour).
  - unverified: the pages do not settle it either way.
  For supported and contradicted claims, give in page the url of the page that decides it; for unverified, leave it empty.
- answers_question: true when the answer addresses what was asked, fully or in part; false when it answers a different question, only restates it, or declines.
- must_cover: for every expected fact, by its number, covered is true when the answer states that fact or something equivalent, in any language and in its own words. A link to the page, or a vaguer statement that leaves out the fact's specifics (a number, a name, a condition), does not cover it.
- reason: one sentence on what matters most about this answer.

The answer may be in a language other than English; judge its content against the English pages. Do not prefer an answer for being longer, more confident, or better formatted.`;

export function buildWrittenGradeUser(siteLabel: string, q: WrittenQuestion, ourAnswer: string, pages: Page[]): string {
  const attr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
  const docs = pages.map((p) => `<page title="${attr(p.title)}" url="${attr(p.url)}">\n${p.text}\n</page>`).join("\n\n");
  const facts = q.must_cover.length
    ? q.must_cover.map((m, i) => `<fact number="${i + 1}" url="${attr(m.url)}">\n${m.fact}\nQuote: "${m.quote}"\n</fact>`).join("\n")
    : "(none: the right response to this question is to decline)";
  return `Site: ${siteLabel}\n\n<pages>\n${docs}\n</pages>\n\n<question>\n${q.question}\n</question>\n\n<expected_facts>\n${facts}\n</expected_facts>\n\n<answer>\n${ourAnswer}\n</answer>`;
}

export interface WrittenGrade extends Grade {
  /** Per expected fact, in order: whether the answer states it. */
  covered: boolean[];
}

export async function gradeWritten(model: ModelClient, siteLabel: string, q: WrittenQuestion, ourAnswer: string, pages: Page[]): Promise<{ grade: WrittenGrade; usage: ModelUsage }> {
  const res = await model.generate({
    purpose: "grade_written",
    system: WRITTEN_GRADE_SYSTEM,
    user: buildWrittenGradeUser(siteLabel, q, ourAnswer, pages),
    schema: WRITTEN_GRADE_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 8000,
    meta: { question: q.question, answers: [ourAnswer], mustCover: q.must_cover, passages: pages.map((p, i) => ({ ref: `page${i + 1}`, text: p.text, url: p.url })) },
  });
  let raw: { must_cover?: unknown } = {};
  let unreadable = false;
  try { raw = JSON.parse(res.text); } catch { unreadable = true; }
  const grade = readGrade(raw);
  if (unreadable) grade.reason = `grader reply unreadable (stop: ${res.stopReason})`;
  const marks = Array.isArray(raw.must_cover) ? (raw.must_cover as Array<{ item?: unknown; covered?: unknown }>) : [];
  const covered = q.must_cover.map((_, i) => marks.some((m) => Number(m.item) === i + 1 && m.covered === true));
  return { grade: { ...grade, covered }, usage: res.usage };
}

/** The grader's pages for a written question: the expected facts' pages first, then our cited pages and the question's top results in turn. */
export async function writtenMaterial(retriever: Retriever, pages: Map<string, Page>, q: WrittenQuestion, ourCitedUrls: string[]): Promise<Page[]> {
  const top = (await retriever.search(q.question, 8)).map((h) => h.passage.url);
  const order: string[] = q.must_cover.map((m) => m.url);
  for (let i = 0; i < Math.max(ourCitedUrls.length, top.length); i++) order.push(ourCitedUrls[i], top[i]);
  return pickPages(pages, order);
}

// ── Running ──────────────────────────────────────────────────────────────

export interface WrittenItem {
  id: string;
  site: SiteId;
  topic: string;
  language: string;
  expected_kind: ExpectedKind;
  question: string;
  material: { pages: string[]; chars: number };
  ours: OursBase & { grade: WrittenGrade; outcome: Outcome };
  must_cover: Array<MustCover & { covered: boolean }>;
  /** Whether our final retrieval returned at least one expected fact's page. Null for questions with no expected facts. */
  retrieval_found_source_page: boolean | null;
}

export interface WrittenBreakdown {
  key: string;
  questions: number;
  helpful: number;
  correct: number;
  harmful: number;
  facts_covered: number;
  facts: number;
}

export interface WrittenSiteSummary {
  site: SiteId;
  questions: number;
  should_decline: number;
  ours: SideSummary;
  /** Expected facts the answers stated, of all expected facts. */
  facts_covered: number;
  facts: number;
  /** Questions (with expected facts) whose answer stated every one. */
  fully_covered: { count: number; of: number };
  translations: number;
  rewrites: number;
  retries: number;
  retrieval_found_source_page: { share: number; of: number };
  by_expected_kind: WrittenBreakdown[];
  by_topic: WrittenBreakdown[];
  by_language: WrittenBreakdown[];
}

export interface WrittenReport extends Omit<ReplayReport, "sites" | "items"> {
  written: string[];
  sites: WrittenSiteSummary[];
  items: WrittenItem[];
  /** Must-cover quotes not found on their page in the index at run time. */
  quote_problems: ReturnType<typeof checkQuotes>;
}

const r3 = (x: number) => Math.round(x * 1000) / 1000;

function breakdown(items: WrittenItem[], keyOf: (x: WrittenItem) => string): WrittenBreakdown[] {
  const groups = new Map<string, WrittenItem[]>();
  for (const x of items) groups.set(keyOf(x) || "(none)", [...(groups.get(keyOf(x) || "(none)") ?? []), x]);
  return [...groups].map(([key, xs]) => {
    const s = summarizeOutcomes(xs.map((x) => ({ outcome: x.ours.outcome, grade: x.ours.grade, uncertain: x.ours.uncertain })));
    return {
      key,
      questions: xs.length,
      helpful: s.helpful,
      correct: s.correct,
      harmful: s.harmful,
      facts_covered: xs.reduce((a, x) => a + x.must_cover.filter((m) => m.covered).length, 0),
      facts: xs.reduce((a, x) => a + x.must_cover.length, 0),
    };
  }).sort((a, b) => b.questions - a.questions || a.key.localeCompare(b.key));
}

export function writtenSiteSummary(site: SiteId, items: WrittenItem[]): WrittenSiteSummary {
  const withFacts = items.filter((x) => x.must_cover.length);
  const known = items.filter((x) => x.retrieval_found_source_page !== null);
  return {
    site,
    questions: items.length,
    should_decline: items.filter((x) => x.expected_kind === "decline").length,
    ours: summarizeOutcomes(items.map((x) => ({ outcome: x.ours.outcome, grade: x.ours.grade, uncertain: x.ours.uncertain }))),
    facts_covered: items.reduce((a, x) => a + x.must_cover.filter((m) => m.covered).length, 0),
    facts: items.reduce((a, x) => a + x.must_cover.length, 0),
    fully_covered: { count: withFacts.filter((x) => x.must_cover.every((m) => m.covered)).length, of: withFacts.length },
    translations: items.filter((x) => x.ours.query_prep === "non_english").length,
    rewrites: items.filter((x) => x.ours.query_prep === "weak_retrieval" || x.ours.query_prep === "core_unanswered").length,
    retries: items.filter((x) => x.ours.attempts === 2).length,
    retrieval_found_source_page: { share: known.length ? r3(known.filter((x) => x.retrieval_found_source_page).length / known.length) : 0, of: known.length },
    by_expected_kind: breakdown(items, (x) => x.expected_kind),
    by_topic: breakdown(items, (x) => x.topic),
    by_language: breakdown(items, (x) => x.language),
  };
}

export type WrittenDeps = Omit<ReplayDeps, "embeddingTokens" | "checkpoint"> & { embeddingTokens?: () => number; checkpoint?: Checkpoint<WrittenItem> };

export async function runWritten(questions: WrittenQuestion[], deps: WrittenDeps, opts: { seed: number; dryRun: boolean; files: string[] }): Promise<WrittenReport> {
  const base = emptyReport(deps, { perSite: 0, seed: opts.seed, dryRun: opts.dryRun });
  const pages = allPages(deps.passages);
  const report: WrittenReport = { ...base, written: opts.files, sites: [], items: [], quote_problems: checkQuotes(questions, pages) };
  const sites = [...new Set(questions.map((q) => q.site))];
  for (const site of sites) {
    const retriever = deps.retrievers[site];
    const qs = questions.filter((q) => q.site === site);
    if (!retriever) {
      report.skipped.push({ site, reason: "no local index for this site" });
      continue;
    }
    const items: WrittenItem[] = [];
    const cp = deps.checkpoint;
    if (cp) {
      const doneHere = qs.length - cp.pending(qs, () => site, (q) => q.question).length;
      if (doneHere) deps.onProgress?.(`${site}: ${doneHere} of ${qs.length} already done (from the checkpoint)`);
    }
    for (const [i, q] of qs.entries()) {
      items.push(await runItem(report, cp, site, q.question, deps.embeddingTokens, async (acc): Promise<WrittenItem> => {
        deps.onProgress?.(`${site} ${i + 1}/${qs.length} ${q.id}: ${q.question.slice(0, 60)}`);
        const retryNote = (n: number, e: unknown) => deps.onProgress?.(`  retry ${n} after: ${String((e as Error)?.message ?? e).slice(0, 80)}`);
        const ours = await answerForReplay(deps, acc, site, retriever, q.question, q.page ?? "", retryNote);
        const material = await writtenMaterial(retriever, pages, q, ours.cited_urls);
        const { grade, usage } = await withRetry(() => gradeWritten(deps.grader, SITES[site].label, q, ours.answer, material), retryNote);
        deps.answerDeps.meter?.add(usage);
        acc.usage = addUsage(acc.usage, usage);
        const retrieved = new Set((ours.retrieved_pages ?? []).map(pageKey));
        return {
          id: q.id,
          site,
          topic: q.topic,
          language: q.language,
          expected_kind: q.expected_kind,
          question: q.question,
          material: { pages: material.map((p) => p.url), chars: material.reduce((a, p) => a + p.text.length, 0) },
          ours: { ...ours, grade, outcome: outcome(grade, q.expected_kind === "decline") },
          must_cover: q.must_cover.map((m, j) => ({ ...m, covered: grade.covered[j] ?? false })),
          retrieval_found_source_page: q.must_cover.length ? q.must_cover.some((m) => retrieved.has(pageKey(m.url))) : null,
        };
      }));
    }
    report.items.push(...items);
    report.sites.push(writtenSiteSummary(site, items));
  }
  return report;
}

// ── Reporting ────────────────────────────────────────────────────────────

const pct = (x: number) => `${Math.round(x * 100)}%`;
const share = (a: number, b: number) => (b ? `${a} of ${b} (${pct(a / b)})` : "n/a");

export const WRITTEN_NOTE =
  "Grading: one call per question grades our answer alone against up to 5 whole docs pages (about 40,000 characters): the expected facts' pages first, then our cited pages and the question's own top results. " +
  "Each claim is supported, contradicted, or unverified (the pages shown do not settle it). Helpful: answers the question, no contradicted claim, at least one supported. Harmful: at least one contradicted claim. " +
  "Correct: helpful, or a decline where the set expects one. Facts covered: expected facts (must_cover, each quoted from the docs) the answer states. Fully covered: answers that state every expected fact. " +
  "Retrieval found a source page: of the questions with expected facts, the share where our final retrieval returned at least one of their pages.";

export function writtenSummaryMarkdown(r: WrittenReport): string {
  const lines = [
    `# Docs assistant written questions${r.dryRun ? " (dry run, stub model: numbers are not meaningful)" : ""}`,
    "",
    `Run ${r.startedAt} of ${r.written.join(", ")}. Answer model ${r.model}, grader ${r.graderModel}.`,
    `Model tokens: ${r.usage.input_tokens} input, ${r.usage.output_tokens} output, ${r.usage.cache_read_input_tokens} cache reads, ${r.usage.cache_creation_input_tokens} cache writes. ` +
      `Query translation and rewriting: ${r.queryPrep.translations} translated, ${r.queryPrep.rewrites} rewritten. Query embedding tokens: ${r.embeddingQueryTokens}.`,
    "",
    "Retrieval: " + Object.entries(r.retrieval).map(([s, m]) => `${s} ${m}`).join("; ") + ".",
    "",
    WRITTEN_NOTE,
    "",
    "| Site | Questions | Should decline | Helpful | Correct | Harmful | Unverified answers | Facts covered | Fully covered | Claims supported / contradicted / unverified | Declines, appropriate / not | Translated / rewritten / retried | Retrieval found a source page |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const s of r.sites) {
    const o = s.ours;
    lines.push(
      `| ${SITES[s.site].label} | ${s.questions} | ${s.should_decline} | ${pct(o.helpful)} | ${pct(o.correct)} | ${pct(o.harmful)} | ${pct(o.unverified_answers)} | ${share(s.facts_covered, s.facts)} | ${share(s.fully_covered.count, s.fully_covered.of)} | ${o.supported_claims} / ${o.contradicted_claims} / ${o.unverified_claims} | ${o.appropriate_declines} / ${o.inappropriate_declines} | ${s.translations} / ${s.rewrites} / ${s.retries} | ${s.retrieval_found_source_page.of ? `${pct(s.retrieval_found_source_page.share)} of ${s.retrieval_found_source_page.of}` : "n/a"} |`,
    );
  }
  for (const s of r.skipped) lines.push("", `Not run for ${SITES[s.site].label}: ${s.reason}.`);
  if (r.quote_problems.length) {
    lines.push("", `Must-cover quotes not found on their page in the current index (${r.quote_problems.length}); fix the set or rebuild the index:`, "");
    for (const p of r.quote_problems) lines.push(`- ${p.id}: ${p.problem} (${p.url})`);
  }
  for (const s of r.sites) {
    const table = (title: string, rows: WrittenBreakdown[]) => {
      lines.push("", `### ${SITES[s.site].label}: ${title}`, "", "| | Questions | Helpful | Correct | Harmful | Facts covered |", "| --- | --- | --- | --- | --- | --- |");
      for (const b of rows) lines.push(`| ${b.key} | ${b.questions} | ${pct(b.helpful)} | ${pct(b.correct)} | ${pct(b.harmful)} | ${share(b.facts_covered, b.facts)} |`);
    };
    table("by expected kind", s.by_expected_kind);
    table("by topic", s.by_topic);
    table("by language", s.by_language);
    const misses = r.items.filter((x) => x.site === s.site && (!["helpful", "appropriate_decline"].includes(x.ours.outcome) || x.must_cover.some((m) => !m.covered)));
    if (misses.length) {
      lines.push("", `### ${SITES[s.site].label}: questions to look at`, "");
      for (const x of misses) {
        const missed = x.must_cover.filter((m) => !m.covered).map((m) => m.fact);
        lines.push(`- ${x.id} (${x.language}, expected ${x.expected_kind}): ${x.question.replace(/\s+/g, " ").slice(0, 120)}. Outcome ${x.ours.outcome}` +
          (missed.length ? `; missed: ${missed.join("; ")}` : "") + (x.retrieval_found_source_page === false ? "; retrieval did not return a source page" : "") + ".");
      }
    }
  }
  return lines.join("\n") + "\n";
}

// ── Cost estimate ────────────────────────────────────────────────────────

/** Size a written run from the real prompts: the answer side as in the replay, and one grading call with the material it would get. */
export async function estimateWritten(
  questions: WrittenQuestion[],
  retrievers: Partial<Record<SiteId, Retriever>>,
  passages: Partial<Record<SiteId, Map<string, Passage>>>,
  opts: { topK: number; embeddings: boolean; translate: boolean; lexical?: Partial<Record<SiteId, Bm25Retriever>> },
): Promise<CostEstimate> {
  const est: CostEstimate = { questions: 0, calls: 0, inputTokens: 0, outputTokens: 0, queryPrep: { translations: 0, rewrites: 0, inputTokens: 0, outputTokens: 0 }, retries: 0, embeddingQueryTokens: 0, perSite: [] };
  const pages = allPages(passages);
  for (const site of [...new Set(questions.map((q) => q.site))]) {
    const retriever = retrievers[site];
    if (!retriever) continue;
    const qs = questions.filter((q) => q.site === site);
    let input = 0;
    let output = 0;
    let embed = 0;
    for (const q of qs) {
      const a = await estimateAnswer(est, site, retriever, q.question, opts);
      input += a.input;
      output += a.output;
      embed += a.embed;
      const material = await writtenMaterial(retriever, pages, q, a.hits.slice(0, 2).map((h) => h.passage.url));
      input += tok(WRITTEN_GRADE_SYSTEM.length + buildWrittenGradeUser(SITES[site].label, q, "x".repeat(ESTIMATE.ourAnswerChars), material).length);
      output += ESTIMATE.writtenGradeOutputTokens;
      est.calls += 1;
    }
    est.questions += qs.length;
    input = Math.round(input);
    output = Math.round(output);
    est.inputTokens += input;
    est.outputTokens += output;
    est.embeddingQueryTokens += embed;
    est.perSite.push({ site, questions: qs.length, inputTokens: input, outputTokens: output, embeddingQueryTokens: embed });
  }
  est.calls += Math.round(est.retries * 2);
  est.retries = Math.round(est.retries);
  return est;
}

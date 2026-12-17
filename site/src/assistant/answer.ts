/**
 * answer(): question in, checked answer out.
 *
 *   retrieve top passages -> one model call that must answer from them, claim
 *   by claim, each with a verbatim quote -> claim check -> result
 *
 * Nothing the model states as fact reaches the reader unchecked: a claim whose
 * quote is not in the passage it cites is dropped. Within that rule the
 * assistant answers as much as it can. When the passages cover part of a
 * question it answers that part, says what is missing, links the closest
 * pages, and flags the answer uncertain. A flat "not found" is kept for
 * questions with no relevant passage at all.
 *
 * Greetings, thanks and "help" get a short reply without retrieval or a model
 * call, and replies follow the language of the question.
 */
import { randomUUID } from "node:crypto";
import { checkClaim, rewriteAbsence, summarize, type CheckedClaim } from "./claims";
import type { Passage } from "./index/chunk";
import { FREEFORM_SCHEMA, FREEFORM_SYSTEM, parseFreeform, pieces, verifyPieces } from "./freeform";
import type { Hit, Retriever } from "./index/retrieve";
import type { SpendMeter } from "./limits";
import { addUsage, ZERO_USAGE, type ModelClient, type ModelUsage } from "./model";
import {
  ANSWER_SCHEMA,
  ANSWER_SYSTEM,
  buildAnswerUser,
  completeClaims,
  numberPassages,
  parseModelAnswer,
  streamedLanguage,
  type AnswerKind,
  type ModelAnswer,
  type PromptPassage,
  type Turn,
  type ModelClaim,
  ANSWER_SCHEMA_COMPOSED,
  ANSWER_SYSTEM_COMPOSED,
} from "./prompt";
import { SITES, type SiteId } from "./sites";
import { guessLanguage, prepareQuery, WEAK_BM25_SCORE, type QueryPrep } from "./translate";
import { Bm25Retriever, rrf } from "./index/retrieve";
import { biased, INTENT_PASSAGES, INTENT_PINNED, intentQueries, networkQuery, normalizePageUrl, offTopicSections, pageHits, refersToPage, SECTION_DEMOTE, selfServiceQuery, withPinned, SUPPLEMENTARY_MAX } from "./context";

export interface Citation {
  url: string;
  title: string;
  quote: string;
}

export interface AnswerResult {
  id: string;
  answer: string;
  citations: Citation[];
  uncertain: boolean;
  reasons: string[];
  /** What kind of reply this was; "none" when no model call was made. */
  kind: AnswerKind | "none";
  /** Answer calls made: 2 when the core ask went unanswered and the search was rewritten and retried. */
  attempts: number;
  model: string;
  usage: ModelUsage;
  latencyMs: number;
  /** Pages retrieved for the question, best first, whether or not the answer used them. */
  retrieved: Array<{ url: string; title: string; heading: string; score: number }>;
  /** Index ids of the passages the kept claims cite. Internal: the replay's grader reads them. */
  citedPassageIds: string[];
  /** The English question and rewritten search queries, for a non-English question or weak retrieval, and what the call cost. Null when none was needed. */
  queryPrep: QueryPrep | null;
  /** What retrieval added beyond the question's own results (see context.ts). */
  context: RetrievalContext;
}

export interface RetrievalContext {
  /** The page the question was asked from, normalized, when one was given. */
  page: string | null;
  /** Sections of that page among the final passages. */
  pagePassages: number;
  /** Passages from other sites (the site's `fallback`) among the final passages. */
  fallbackPassages: number;
  /** The question was about the reader's own wallet, address or balance. */
  selfService: boolean;
}

export interface AnswerRequest {
  question: string;
  site: SiteId;
  history?: Turn[];
  /** URL of the page the question was asked from. Its sections are searched too, and the model is told about it. */
  page?: string;
  /** fast (the default) or thorough: the widget's mode switch. Thorough reads four more passages and always searches the question several ways. */
  mode?: "fast" | "thorough";
}

export type AnswerEvent =
  | { type: "claim"; text: string; citation: Citation | null; n: number; continues?: boolean }
  /** The first attempt missed the core ask; claims streamed so far are replaced by the retry's. */
  | { type: "retry" }
  | { type: "done"; result: AnswerResult };

export interface AnswerDeps {
  /** composed (the default), quoted or freeform; else ASSISTANT_ANSWER_STYLE (answerStyle). */
  style?: "quoted" | "composed" | "freeform";
  retriever: Retriever;
  model: ModelClient;
  topK: number;
  maxOutputTokens: number;
  maxDroppedShare: number;
  meter?: SpendMeter;
  /** Small model that translates and rewrites questions into search queries. Without it, retrieval uses the question as asked. */
  translator?: ModelClient;
  /** The site's BM25 index, for judging whether retrieval was weak. Defaults to `retriever` when that is BM25. */
  lexical?: Bm25Retriever;
  /** Top BM25 score below which retrieval counts as weak. Defaults to WEAK_BM25_SCORE, calibrated on the full indexes. */
  weakScore?: number;
  /** Other sites' pages, searched as well when retrieval is weak or the core ask was missed (src/sites.ts `fallback`). */
  fallback?: Retriever;
  /** Free-form style: the model that verifies the written answer's pieces; the answer model when absent. */
  verifier?: ModelClient;
  /** The site's supplementary sources (blogs, course, READMEs): up to SUPPLEMENTARY_MAX of their passages join the docs'. */
  supplementary?: Retriever;
}

export const OVER_CAP_MESSAGE =
  "The docs assistant has reached its usage limit for this month. Search the docs, or ask again next month.";
export const OVER_DAILY_CAP_MESSAGE =
  "The docs assistant has reached its usage limit for today. Search the docs, or ask again tomorrow.";

/** Passages taken from another site's pages per search query, at most. */
const FALLBACK_PER_QUERY = 3;
/** How many earlier turns go into the prompt. Older context costs tokens and rarely changes the answer. */
const HISTORY_TURNS = 6;
const HISTORY_CHARS = 2000;
/** Longest conversational or out-of-scope message shown. These carry no citations, so they stay short. */
const MAX_MESSAGE_CHARS = 600;

/**
 * Messages that are not questions. Answered locally: retrieving docs for "ok"
 * finds nothing useful, and a model call to say "ask me something" is waste.
 */
const SMALL_TALK = /^(ok(ay)?|k|kk|thanks?( you)?|thank u|thx|ty|cool|great|nice|got it|hi|hello|hey|yo|help|help me|\?+|test|yes|no)[\s!.?]*$/i;

export function smallTalkReply(question: string, siteLabel: string): string | null {
  const q = question.trim();
  // Emoji- or punctuation-only messages (no letters or digits) are not questions.
  const wordless = q.length > 0 && q.length <= 12 && !/[\p{L}\p{N}]/u.test(q);
  if (!SMALL_TALK.test(q) && !wordless) return null;
  if (wordless || /^(help|help me|hi|hello|hey|yo|test|\?+)/i.test(q)) {
    return `Ask me a question about the ${siteLabel} docs, such as how to do something or what an error means. I answer from the docs and link the sections I used.`;
  }
  return `Glad to help. Ask another question about the ${siteLabel} docs any time.`;
}

function titleFor(p: PromptPassage): string {
  return p.passage.heading ? `${p.passage.title}: ${p.passage.heading}` : p.passage.title;
}

function citationFor(c: CheckedClaim): Citation {
  return { url: c.passage!.passage.url, title: titleFor(c.passage!), quote: c.quote.trim() };
}

/**
 * The search query. A follow-up ("and on testnet?") means little on its own, so
 * the previous user question is added to it.
 */
export function retrievalQuery(question: string, history: Turn[] = []): string {
  const lastUser = [...history].reverse().find((t) => t.role === "user");
  return lastUser ? `${question}\n${lastUser.content.slice(0, 500)}` : question;
}

/** Up to three distinct pages as a Markdown list. */
function pageLinks(passages: Array<{ url: string; title: string }>): string {
  const pages = [...new Map(passages.map((p) => [p.url.split("#")[0], p])).values()].slice(0, 3);
  return pages.map((p) => `- [${p.title}](${p.url})`).join("\n");
}

/**
 * The fixed sentences for what the assistant could not find, in the languages
 * questions arrive in. Fixed, not written by the model, so they can only ever
 * say what our search found, never what the docs lack.
 */
const COULD_NOT_FIND_PART: Record<string, string> = {
  en: "I couldn't find a direct answer to part of this in the pages I searched. These pages are the closest:",
  vi: "Tôi không tìm thấy câu trả lời trực tiếp cho một phần câu hỏi này trong các trang tôi đã tìm. Đây là những trang gần nhất:",
  zh: "在我搜索的页面中，没有找到这个问题部分内容的直接答案。以下是最接近的页面：",
  tr: "Aradığım sayfalarda bu sorunun bir kısmına doğrudan bir yanıt bulamadım. En yakın sayfalar şunlar:",
  it: "Non ho trovato una risposta diretta a parte di questa domanda nelle pagine che ho cercato. Queste sono le pagine più vicine:",
  ru: "Я не нашёл прямого ответа на часть этого вопроса на просмотренных страницах. Ближайшие страницы:",
  es: "No encontré una respuesta directa a parte de esta pregunta en las páginas que busqué. Estas son las páginas más cercanas:",
};
const COULD_NOT_FIND_ALL: Record<string, string> = {
  en: "I couldn't find a direct answer to this in the pages I searched. These pages are the closest:",
  vi: "Tôi không tìm thấy câu trả lời trực tiếp cho câu hỏi này trong các trang tôi đã tìm. Đây là những trang gần nhất:",
  zh: "在我搜索的页面中，没有找到这个问题的直接答案。以下是最接近的页面：",
  tr: "Aradığım sayfalarda bu soruya doğrudan bir yanıt bulamadım. En yakın sayfalar şunlar:",
  it: "Non ho trovato una risposta diretta a questa domanda nelle pagine che ho cercato. Queste sono le pagine più vicine:",
  ru: "Я не нашёл прямого ответа на этот вопрос на просмотренных страницах. Ближайшие страницы:",
  es: "No encontré una respuesta directa a esta pregunta en las páginas que busqué. Estas son las páginas más cercanas:",
};

/**
 * Lead sentence for a yes/no question the passages do not settle: the reader
 * learns first that there is no direct yes or no, then what the pages say.
 * Fixed, like the sentences above, so it only ever describes our search.
 */
const NO_DIRECT_YES_NO: Record<string, string> = {
  en: "I couldn't find a direct yes or no to this in the pages I searched. Here is what they say:",
  vi: "Tôi không tìm thấy câu trả lời có hoặc không trực tiếp trong các trang tôi đã tìm. Đây là những gì các trang đó nói:",
  zh: "在我搜索的页面中，没有找到对此问题直接的“是”或“否”答案。以下是这些页面的相关内容：",
  tr: "Aradığım sayfalarda buna doğrudan bir evet ya da hayır yanıtı bulamadım. Sayfaların söyledikleri şunlar:",
  it: "Non ho trovato un sì o un no diretto nelle pagine che ho cercato. Ecco cosa dicono:",
  ru: "На просмотренных страницах я не нашёл прямого ответа «да» или «нет». Вот что там сказано:",
  es: "No encontré un sí o un no directo en las páginas que busqué. Esto es lo que dicen:",
};

export function noDirectYesNo(language: string): string {
  return NO_DIRECT_YES_NO[language] ?? NO_DIRECT_YES_NO.en;
}

export function couldNotFind(language: string, part: boolean): string {
  const table = part ? COULD_NOT_FIND_PART : COULD_NOT_FIND_ALL;
  return table[language] ?? table.en;
}

/**
 * The "couldn't find a direct answer" paragraph of a rendered answer, if it
 * has one, so a client can show it as a note. Null for a complete answer.
 */
export function missingNote(answerText: string): string | null {
  const paragraphs = answerText.split(/\n\s*\n/).map((p) => p.trim());
  const fixed = new Set([...Object.values(COULD_NOT_FIND_PART), ...Object.values(COULD_NOT_FIND_ALL), ...Object.values(NO_DIRECT_YES_NO)]);
  return paragraphs.find((p) => fixed.has(p) || /^I couldn't find a direct answer to this in the .* docs pages I searched\./.test(p)) ?? null;
}

/** Says what our search found, never what the docs lack. */
function notFoundText(siteLabel: string, links = true): string {
  return `I couldn't find a direct answer to this in the ${siteLabel} docs pages I searched. ${links ? "These pages may help, or try rephrasing the question." : "Try rephrasing the question, or search the docs directly."}`;
}

/** Render kept claims as Markdown with numbered citation markers. */
const corpora = new WeakMap<Passage[], string>();
/** The site index's text, lower-cased, built once per index: where built code's names are looked up. */
function corpusText(passages: Passage[] | undefined): string {
  if (!passages?.length) return "";
  let text = corpora.get(passages);
  if (text === undefined) corpora.set(passages, (text = passages.map((p) => p.text).join("\n").toLowerCase()));
  return text;
}

export function renderAnswer(kept: CheckedClaim[], citations: Citation[]): string {
  const block = (t: string) => /^(```|[-*] |\d+\. |\|)/.test(t) || t.endsWith("```");
  let out = "";
  kept.forEach((c, i) => {
    const n = c.passage ? citations.findIndex((x) => x.url === c.passage!.passage.url && x.quote === c.quote.trim()) + 1 : 0;
    const text = c.text.trim();
    // A marker after a closing code fence would render inside the next paragraph; put it on its own line.
    // So does a marker after a table: on its last row it would become a table cell.
    const piece = !n ? text : text.endsWith("```") ? `${text}\n[${n}]` : /(^|\n)\|.*\|$/.test(text) ? `${text}\n\n[${n}]` : `${text} [${n}]`;
    // The composed style joins a claim that continues the previous one into its paragraph; blocks never join.
    const join = i > 0 && c.continues && !block(text) && !block(kept[i - 1].text.trim());
    // A list item after a list item stays in the same list (numbered steps written one claim each read as one list).
    const isItem = (s: string) => /^([-*] |\d+\. )/.test(s.trim()) && !s.trim().includes("\n\n");
    const listNext = i > 0 && isItem(text) && isItem(kept[i - 1].text);
    out += i === 0 ? piece : join ? ` ${piece}` : listNext ? `\n${piece}` : `\n\n${piece}`;
  });
  return out;
}

/**
 * The answer style: quoted (every claim a checked quote), composed (prompt.ts, ANSWER_SYSTEM_COMPOSED), or freeform
 * (freeform.ts: a written answer, then each piece verified and checked as composed claims are).
 */
export function answerStyle(deps: Pick<AnswerDeps, "style">, env: NodeJS.ProcessEnv = process.env): "quoted" | "composed" | "freeform" {
  // composed is the default from 14 December 2026: the house style, every product fact still checked.
  const s = deps.style ?? env.ASSISTANT_ANSWER_STYLE;
  return s === "quoted" || s === "freeform" ? s : "composed";
}

export async function answer(req: AnswerRequest, deps: AnswerDeps, onEvent?: (e: AnswerEvent) => void): Promise<AnswerResult> {
  const started = Date.now();
  const style = answerStyle(deps);
  const freeform = style === "freeform";
  // The free-form style's pieces are checked by the composed rules.
  const composed = style !== "quoted";
  // The composed style reads more of the docs: four more passages, and every question searched several ways.
  const thorough = req.mode === "thorough";
  const topK = deps.topK + (composed ? 4 : 0) + (thorough ? 4 : 0);
  const id = randomUUID();
  const site = SITES[req.site];
  let retrieved: AnswerResult["retrieved"] = [];
  let queryPrep: QueryPrep | null = null;
  const pageKey = normalizePageUrl(req.page);
  const context: RetrievalContext = { page: pageKey, pagePassages: 0, fallbackPassages: 0, selfService: false };
  let hits: Hit[] = [];
  const finish = (partial: Omit<AnswerResult, "id" | "latencyMs" | "retrieved" | "citedPassageIds" | "queryPrep" | "attempts" | "context"> & { citedPassageIds?: string[]; attempts?: number }): AnswerResult => {
    context.pagePassages = pageKey ? hits.filter((h) => normalizePageUrl(h.passage.url.split("#")[0]) === pageKey).length : 0;
    context.fallbackPassages = hits.filter((h) => h.passage.site !== req.site).length;
    const result: AnswerResult = { id, ...partial, attempts: partial.attempts ?? 0, citedPassageIds: partial.citedPassageIds ?? [], latencyMs: Date.now() - started, retrieved, queryPrep, context };
    onEvent?.({ type: "done", result });
    return result;
  };

  const small = smallTalkReply(req.question, site.label);
  if (small) {
    return finish({ answer: small, citations: [], uncertain: false, reasons: ["conversational message, not a docs question"], kind: "conversational", model: "none", usage: ZERO_USAGE });
  }

  const history = (req.history ?? []).slice(-HISTORY_TURNS).map((t) => ({ role: t.role, content: t.content.slice(0, HISTORY_CHARS) }));
  const query = retrievalQuery(req.question, history);
  // Sections of the site the question is not about rank lower (context.ts).
  let offTopic = offTopicSections(req.site, [query], req.page);
  let retriever = biased(deps.retriever, req.site, offTopic);
  hits = await retriever.search(query, topK);
  const lexical = deps.lexical ?? (deps.retriever instanceof Bm25Retriever ? deps.retriever : undefined);
  // The best on-topic score: a passage from a section the question is not about counts at its demoted score.
  const topScore = lexical
    ? Math.max(0, ...lexical.search(query, 10).map((h) => (h.passage.site === req.site && offTopic.has(h.passage.section) ? h.score * SECTION_DEMOTE : h.score)))
    : null;
  const weak = topScore !== null && topScore < (deps.weakScore ?? WEAK_BM25_SCORE);

  // The reader's page: its best-matching sections, ranked with the rest.
  let pageTitle: string | null = null;
  if (lexical && pageKey && req.page) {
    const page = pageHits(lexical, req.page, query, topScore ?? 0, refersToPage(req.question));
    pageTitle = page.title;
    if (page.hits.length) hits = rrf([hits, page.hits], topK);
  }
  // "Show my wallet": the commands that let the reader check it themselves.
  const selfService = selfServiceQuery(req.question);
  if (selfService) {
    context.selfService = true;
    hits = rrf([hits, await retriever.search(selfService, topK)], topK);
  }
  // "Which chain / network": the page that lists the networks.
  const network = networkQuery(req.question);
  if (network) hits = rrf([hits, await retriever.search(network, topK)], topK);
  // Requirements, cost and reward questions: the pages that answer them in the docs' words (context.ts).
  // Their best passages keep a place in the final results (`pinned`).
  const intents = new Set<string>();
  const pinned: Hit[] = [];
  const addIntents = async (texts: string[]) => {
    const found = intentQueries(req.site, texts).filter((i) => !intents.has(i.name));
    for (const i of found) intents.add(i.name);
    const lists = await Promise.all(found.map((i) => retriever.search(i.query, INTENT_PASSAGES)));
    for (const l of lists) pinned.push(...l.slice(0, INTENT_PINNED));
    return lists;
  };
  const intentLists = await addIntents([query]);
  if (intentLists.length) hits = rrf([hits, ...intentLists], topK);

  const reason: QueryPrep["reason"] | null = guessLanguage(req.question) !== "en" ? "non_english" : weak ? "weak_retrieval" : composed || thorough ? "expand" : null;
  /** Other sites' pages for these queries, when the site has a fallback. */
  // Only passages that match a query at least as well as the site's own best
  // result for it join: weak retrieval should not pull in another site's
  // pages that match no better.
  const fallbackLists = async (queries: string[]) =>
    deps.fallback
      ? Promise.all(queries.map(async (q) => {
          const own = lexical ? (lexical.search(q, 1)[0]?.score ?? 0) : 0;
          return (await deps.fallback!.search(q, FALLBACK_PER_QUERY)).filter((h) => h.score > own);
        }))
      : [];
  let fallbackSearched = false;
  if (deps.translator && reason && !deps.meter?.check().over) {
    queryPrep = await prepareQuery(deps.translator, req.question, reason, topScore, "", req.page);
    if (queryPrep) {
      deps.meter?.add(queryPrep.usage);
      // The English rendering can name a section the original did not ("trí nhớ" is memory).
      const english = offTopicSections(req.site, [query, queryPrep.english], req.page);
      if ([...offTopic].some((s) => !english.has(s))) {
        offTopic = english;
        retriever = biased(deps.retriever, req.site, offTopic);
        hits = await retriever.search(query, topK);
      }
      // The original's results stay in the mix: they hold the exact
      // identifiers and code the question contains.
      const extra = [...(queryPrep.english !== req.question ? [retrievalQuery(queryPrep.english, history)] : []), ...queryPrep.queries];
      const lists = [hits, ...(await Promise.all(extra.map((q) => retriever.search(q, topK)))), ...(await addIntents([queryPrep.english]))];
      if (weak) {
        lists.push(...(await fallbackLists([query, ...extra])));
        fallbackSearched = true;
      }
      hits = rrf(lists, topK);
    }
  }
  if (weak && !fallbackSearched && deps.fallback) {
    hits = rrf([hits, ...(await fallbackLists([query]))], topK);
    fallbackSearched = true;
  }
  hits = withPinned(hits, pinned, topK);
  if (deps.supplementary) {
    // What Kapa also answers from (blog posts, the course, READMEs), added to the docs passages rather than ranked
    // against them: at most SUPPLEMENTARY_MAX, each matching at least as well as the weak-retrieval bar.
    const bar = deps.weakScore ?? WEAK_BM25_SCORE;
    const queries = [query, ...(queryPrep?.english && queryPrep.english !== req.question ? [retrievalQuery(queryPrep.english, history)] : [])];
    const seen = new Set(hits.map((h) => h.passage.id));
    const lists = await Promise.all(queries.map((q) => deps.supplementary!.search(q, SUPPLEMENTARY_MAX)));
    const extra = rrf(lists.map((l) => l.filter((h) => h.score >= bar)), SUPPLEMENTARY_MAX * 2).filter((h) => !seen.has(h.passage.id));
    hits = [...hits, ...extra.slice(0, SUPPLEMENTARY_MAX)];
  }
  retrieved = hits.map((h) => ({ url: h.passage.url, title: h.passage.title, heading: h.passage.heading, score: Math.round(h.score * 1000) / 1000 }));

  const cap = deps.meter?.check();
  if (cap?.over) {
    return finish({ answer: cap.period === "day" ? OVER_DAILY_CAP_MESSAGE : OVER_CAP_MESSAGE, citations: [], uncertain: true, reasons: [cap.reason], kind: "none", model: "none", usage: ZERO_USAGE });
  }
  if (!hits.length) {
    return finish({ answer: notFoundText(site.label, false), citations: [], uncertain: true, reasons: ["no docs passage matched the question"], kind: "none", model: "none", usage: ZERO_USAGE });
  }

  // Only a reply that says it is English gets the claim/quote term-overlap
  // test; for any other language the claim is a translation of its quote.
  const crossLanguage = (lang: string | undefined) => lang !== "en";

  /**
   * One model call over a set of passages. Claims are checked and emitted as
   * the stream completes them; the final pass re-checks every claim with the
   * same rules, so what was streamed is what is kept.
   */
  const attempt = async (attemptHits: Hit[]) => {
    const passages = numberPassages(attemptHits.map((h) => h.passage));
    const byRef = new Map(passages.map((p) => [p.ref, p]));
    // What built code may name: the whole pages the passages come from (a module's reference page names every function
    // in it, though only some sections were retrieved), and the reader's own question (prompt.ts, built).
    const pageUrls = new Set(passages.map((p) => p.passage.url.split("#")[0]));
    const onPages = composed && lexical ? lexical.passages.filter((x) => pageUrls.has(x.url.split("#")[0])).map((x) => x.text) : [];
    const sources = `${passages.map((p) => p.passage.text).join("\n")}\n${onPages.join("\n")}\n${req.question}`;
    const corpus = composed ? corpusText(deps.lexical?.passages) : "";
    const check = (c: ModelClaim, lang: string | undefined) => checkClaim(c, byRef, { crossLanguage: crossLanguage(lang), composed, sources, corpus });
    const citations: Citation[] = [];
    const streamed = new Set<number>();
    let buffer = "";
    const onText = onEvent
      ? (delta: string) => {
          buffer += delta;
          const lang = streamedLanguage(buffer);
          completeClaims(buffer).forEach((claim, i) => {
            if (streamed.has(i)) return;
            streamed.add(i);
            const checked = check(claim, lang);
            if (!checked.ok) return;
            // A general claim cites nothing; the widget shows it without a marker.
            if (!checked.passage) { onEvent({ type: "claim", text: checked.text, citation: null, n: 0, continues: !!checked.continues }); return; }
            const citation = citationFor(checked);
            let n = citations.findIndex((c) => c.url === citation.url && c.quote === citation.quote) + 1;
            if (!n) n = citations.push(citation);
            onEvent({ type: "claim", text: checked.text, citation, n, continues: !!checked.continues });
          });
        }
      : undefined;
    if (freeform) {
      const written = await deps.model.generate({
        purpose: "answer",
        system: FREEFORM_SYSTEM,
        user: buildAnswerUser(site.label, req.question, passages, history, pageKey ? { url: req.page!, title: pageTitle } : undefined),
        schema: FREEFORM_SCHEMA as unknown as Record<string, unknown>,
        maxTokens: deps.maxOutputTokens,
        meta: { question: req.question, freeform: true, passages: passages.map((p) => ({ ref: p.ref, text: p.passage.text })) },
      });
      deps.meter?.add(written.usage);
      const draft = written.stopReason === "refusal" ? null : parseFreeform(written.text);
      if (!draft) return { hits: attemptHits, byRef, citations, check, response: written, parsed: null };
      const replyOnly = draft.kind === "conversational" || draft.kind === "out_of_scope" || !draft.answer.trim();
      const verified = replyOnly ? null : await verifyPieces(deps.verifier ?? deps.model, site.label, req.question, pieces(draft.answer), passages);
      if (verified?.usage) deps.meter?.add(verified.usage);
      const response = verified?.usage ? { ...written, usage: addUsage(written.usage, verified.usage) } : written;
      const { answer: _draft, ...rest } = draft;
      return { hits: attemptHits, byRef, citations, check, response, parsed: { ...rest, claims: verified?.claims ?? [] } as ModelAnswer };
    }
    const response = await deps.model.generate(
      {
        purpose: "answer",
        system: composed ? ANSWER_SYSTEM_COMPOSED : ANSWER_SYSTEM,
        user: buildAnswerUser(site.label, req.question, passages, history, pageKey ? { url: req.page!, title: pageTitle } : undefined),
        schema: (composed ? ANSWER_SCHEMA_COMPOSED : ANSWER_SCHEMA) as unknown as Record<string, unknown>,
        maxTokens: deps.maxOutputTokens,
        meta: { question: req.question, passages: passages.map((p) => ({ ref: p.ref, text: p.passage.text })) },
      },
      onText,
    );
    deps.meter?.add(response.usage);
    return { hits: attemptHits, byRef, citations, check, response, parsed: response.stopReason === "refusal" ? null : parseModelAnswer(response.text) };
  };

  let run = await attempt(hits);
  let usage = run.response.usage;
  let attempts = 1;

  // The core ask went unanswered and no rewrite has run: rewrite the search
  // around the core ask and try once more. A partial answer that skips the
  // point is the failure this catches (a wallet question answered with
  // list commands but not `sui client new-address`).
  const coreMissed = (p: ModelAnswer | null) => !!p && (p.kind === "not_covered" || (p.kind === "partial" && !p.coreAnswered));
  if (coreMissed(run.parsed) && deps.translator && !queryPrep && !deps.meter?.check().over) {
    const prep = await prepareQuery(deps.translator, req.question, "core_unanswered", topScore, run.parsed!.coreAsk, req.page);
    if (prep) {
      queryPrep = prep;
      deps.meter?.add(prep.usage);
      const extra = [...(prep.english !== req.question ? [retrievalQuery(prep.english, history)] : []), ...prep.queries, ...(run.parsed!.coreAsk ? [run.parsed!.coreAsk] : [])];
      const lists = [hits, ...(await Promise.all(extra.map((q) => retriever.search(q, topK))))];
      // The core ask may be answered on another site's pages (src/sites.ts `fallback`).
      if (!fallbackSearched) lists.push(...(await fallbackLists([query, ...extra])));
      const retryHits = withPinned(rrf(lists, topK), pinned, topK);
      const same = retryHits.length === hits.length && retryHits.every((h, i) => h.passage.id === hits[i].passage.id);
      if (!same) {
        onEvent?.({ type: "retry" });
        const second = await attempt(retryHits);
        usage = addUsage(usage, second.response.usage);
        attempts = 2;
        // Keep the retry unless it came back worse (unparseable or refused).
        if (second.parsed) run = second;
        hits = run.hits;
        retrieved = hits.map((h) => ({ url: h.passage.url, title: h.passage.title, heading: h.passage.heading, score: Math.round(h.score * 1000) / 1000 }));
      }
    }
  }

  const { byRef, citations, response, parsed, check } = run;
  const fallback = (reason: string) =>
    finish({
      answer: `${notFoundText(site.label)}\n\n${pageLinks(hits.map((h) => h.passage))}`,
      citations: [],
      uncertain: true,
      reasons: [reason],
      kind: "none",
      model: response.model,
      usage,
      attempts,
    });
  if (response.stopReason === "refusal") return fallback("the model declined to answer (refusal)");
  if (!parsed) return fallback(response.stopReason === "max_tokens" ? "the reply was cut off at the output limit" : "the reply was not valid JSON");

  if (parsed.kind === "conversational" || parsed.kind === "out_of_scope") {
    const summary = summarize([], parsed.kind, "", deps.maxDroppedShare);
    const message = rewriteAbsence(parsed.message.trim().slice(0, MAX_MESSAGE_CHARS)) || smallTalkReply("help", site.label)!;
    return finish({ answer: message, citations: [], uncertain: summary.uncertain, reasons: summary.reasons, kind: parsed.kind, model: response.model, usage, attempts });
  }

  // "partial" means the core ask is unanswered. A partial reply that says the
  // core ask is answered is a complete answer with a missing side detail, and
  // is treated as one: no missing-note, not uncertain.
  const kind: AnswerKind = parsed.kind === "partial" && parsed.coreAnswered ? "answer" : parsed.kind;
  const checked = parsed.claims.map((c) => check(c, parsed.language));
  const summary = summarize(checked, kind, parsed.gaps, deps.maxDroppedShare);
  for (const c of summary.kept) {
    if (!c.passage) continue;
    const citation = citationFor(c);
    if (!citations.some((x) => x.url === citation.url && x.quote === citation.quote)) citations.push(citation);
  }
  // Citations streamed for claims the final reply no longer contains are not kept.
  const used = citations.filter((x) => summary.kept.some((c) => c.passage?.passage.url === x.url && c.quote.trim() === x.quote));

  // The closest pages the model named, else the top retrieved ones.
  const related = parsed.related.map((r) => byRef.get(r.trim().toUpperCase())?.passage).filter((p): p is NonNullable<typeof p> => !!p);
  const links = pageLinks((related.length ? related : hits.slice(0, 3).map((h) => h.passage)).map((p) => ({ url: p.url, title: p.title })));

  // What the model could not find is never shown in its own words. The
  // missing-note (a fixed sentence and the closest pages) appears only when
  // the core ask went unanswered, never beside a complete answer. The model's
  // `missing` topics go to the log (reasons) only.
  const showMissing = kind === "partial" || kind === "not_covered" || !summary.kept.length;
  const parts: string[] = [];
  // An unsettled yes/no question: say so first, then what the pages say, then the closest pages.
  const yesNoLead = showMissing && parsed.questionType === "yes_no" && summary.kept.length > 0;
  if (yesNoLead) parts.push(noDirectYesNo(parsed.language || "en"));
  if (summary.kept.length) parts.push(renderAnswer(summary.kept, used));
  // The composed style leaves out what failed its check without saying so in the answer; the reasons log it.
  if (!composed && summary.dropped.length && summary.kept.length && parsed.language === "en") parts.push("Parts of this answer could not be checked against the docs and were left out.");
  if (yesNoLead) {
    if (links) parts.push(links);
  } else if (showMissing) {
    parts.push(couldNotFind(parsed.language || "en", summary.kept.length > 0));
    if (links) parts.push(links);
  }
  return finish({
    answer: parts.join("\n\n"),
    citations: used,
    uncertain: summary.uncertain,
    reasons: [
      ...summary.reasons,
      ...(parsed.coreAsk ? [`core ask: ${parsed.coreAsk}${parsed.coreAnswered ? " (answered)" : " (not answered)"}`] : []),
      ...(parsed.questionType !== "other" ? [`question type: ${parsed.questionType}`] : []),
    ],
    kind,
    model: response.model,
    usage,
    attempts,
    citedPassageIds: [...new Set(summary.kept.filter((c) => c.passage).map((c) => c.passage!.passage.id))],
  });
}

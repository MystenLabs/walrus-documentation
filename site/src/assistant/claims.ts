/**
 * The claim check: a claim reaches the reader only if its quote is really in
 * the passage it cites.
 *
 * Mechanical on purpose. It cannot tell whether the claim follows from the
 * quote, but it catches the failure that matters most for a docs assistant: an
 * answer that sounds sourced and is not. Same rule and normalisation as
 * tools/correspondence/verify.py and tools/community_qa/source_corpus.py.
 */
import type { PromptPassage } from "./prompt";
import type { AnswerKind, ModelClaim } from "./prompt";
import { tokenize } from "./index/tokenize";

/** Shorter quotes match by accident ("the object", "returns a"). */
export const MIN_QUOTE_CHARS = 20;

/**
 * Whitespace-collapsed, case-folded, and with the Markdown a model drops when it
 * quotes rendered text (backticks, emphasis, link targets) removed from both
 * sides, so quoting the sentence a reader sees on the page counts.
 */
export function normalize(s: string): string {
  return (s ?? "")
    .normalize("NFKC")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function quoteIn(quote: string, passageText: string): boolean {
  const q = normalize(quote).replace(/^["']|["']$/g, "").replace(/\.\.\.$|…$/, "").trim();
  return q.length >= MIN_QUOTE_CHARS && normalize(passageText).includes(q);
}

/**
 * Statements about what the documentation contains. The answer model sees a
 * few passages, not the docs, so it cannot know what the docs lack; in the
 * 9 December replays almost every contradicted claim of ours was one of these
 * ("No direct definition of store ability in these pages", "No walrus CLI
 * option for uploading a directory exists in the docs") about something the
 * docs do cover.
 *
 * Detected by structure rather than by phrase: a sentence whose subject is
 * the docs or the pages, with a negation or a not-found word. Each claim also
 * carries an English rendering from the model, which is what gets checked
 * when the answer is in another language; as a second net, a non-English
 * claim that names the docs in its own language is treated the same way.
 */
const DOCS_SUBJECT = new RegExp(
  [
    // "docs" and "documentation", but not "doc" (Move doc comments are a real topic).
    "\\b(?:docs|documentation|passages?|knowledge\\s+(?:base|sources?)|(?:provided|given)\\s+(?:material|context|sources?))\\b",
    // "these pages", "no single page", "the pages", "this page"; not "the page", which Walrus Sites answers use for web pages.
    "\\b(?:these|those|any|no|single|each|every|docs|documentation)\\s+(?:\\w+\\s+)?pages?\\b",
    "\\bthe\\s+pages\\b",
    "\\bthis\\s+page\\b",
  ].join("|"),
  "i",
);
const NEGATION = /\b(?:no|not|none|nothing|never|without|missing|absent|lacks?|lacking|unclear|unavailable|silent|only|neither|nor|cannot|can't|isn't|aren't|doesn't|don't|didn't|wasn't|weren't)\b|n't\b|\bnot\s+found\b|\bcould(?:n't| not)\s+find\b/i;
/** "the docs" in the languages questions arrive in. */
const DOCS_NATIVE = /tài liệu|文档|文件中|文档中|页面|belgeler|dokümantasyon|documentazione|nelle pagine|документаци|на страниц|documentación|documentação|dokumentasi|문서|ドキュメント|documentation/i;

/**
 * The same statement with no subject: "There is no direct indication of the
 * recommended OS", "Upgrading from 22 to 24 is not documented", "No
 * confirmation that X works". In the 10 December Walrus replay a Russian claim
 * of this shape ("Прямого указания рекомендуемой версии ОС ... нет") passed
 * the check, because it never names the docs, and the grader found Ubuntu
 * 24.04 recommended on the storage-node setup page.
 *
 * Detected by what is said to be missing: a statement, mention, indication,
 * confirmation or recommendation (things a text gives), or a statement that
 * something is not documented, mentioned or specified. Information, details
 * and data count only after "there is no", since "the blob carries no
 * information about its uploader" is a real claim. Conditionals ("if the gas
 * budget is not specified, ...") describe behavior and are left alone.
 */
const MISSING_STATEMENT = new RegExp(
  [
    "\\b(?:no|not\\s+any|without\\s+any)\\s+(?:\\w+\\s+){0,2}?(?:mention|indication|statement|confirmation|guidance|recommendation|specification|explanation|reference|figure)s?\\s+(?:of|about|on|for|regarding|that|whether|as\\s+to|how|which|what)\\b",
    "\\bthere\\s+(?:is|are|was|were)\\s+no\\s+(?:\\w+\\s+){0,2}?(?:information|details?|data|mention|indication|statement|confirmation|guidance|recommendation|figure|number)s?\\b",
    "\\b(?:not|never|isn't|aren't|wasn't|weren't)\\s+(?:been\\s+)?(?:explicitly\\s+|directly\\s+|specifically\\s+|clearly\\s+|officially\\s+|separately\\s+)?(?:documented|mentioned|specified|stated|discussed|explained)\\b",
    "\\bundocumented\\b",
  ].join("|"),
  "i",
);
const CONDITIONAL = /\b(?:if|when|whenever|unless|otherwise)\b/i;
/** The same shapes in the languages questions arrive in, for claims without an English rendering. */
const MISSING_STATEMENT_NATIVE = new RegExp(
  [
    // ru: "нет прямого указания", "не указано", "не упоминается"
    "нет\\s+(?:\\S+\\s+){0,2}?(?:указани|упоминани|информаци|рекомендаци|подтверждени|сведени|данных)",
    "(?:указани|упоминани|информаци|рекомендаци|подтверждени|сведени)\\S*[^.!?]{0,120}\\sнет(?=[\\s.,!?;:]|$)",
    "не\\s+(?:указан|упомина|описан|документирован|уточня|сказано|приводит)",
    // vi
    "không\\s+(?:có\\s+)?(?:đề cập|nêu rõ|ghi rõ|mô tả|thông tin|xác nhận|khuyến nghị cụ thể)",
    "chưa\\s+(?:được\\s+)?(?:đề cập|ghi|mô tả|xác nhận)",
    // zh
    "没有(?:明确|直接|具体)?(?:提到|提及|说明|指出|给出|记载|推荐)",
    "未(?:明确|直接)?(?:提及|说明|注明|指出|给出)",
    // fr, es, it, tr
    "(?:n'est|ne sont|n'a|n'ont)\\s+pas\\s+(?:été\\s+)?(?:mentionn|précis|indiqu|document|spécifi|décrit)",
    "aucune?\\s+(?:mention|indication|information|précision|recommandation|confirmation)",
    "no\\s+se\\s+(?:menciona|especifica|indica|documenta|detalla)",
    "no\\s+(?:hay|existe)\\s+(?:ninguna\\s+)?(?:mención|indicación|información|recomendación|confirmación)",
    "non\\s+(?:è|sono|viene|vengono)\\s+(?:esplicitamente\\s+)?(?:menzionat|specificat|indicat|documentat|descritt)",
    "nessuna\\s+(?:menzione|indicazione|informazione|raccomandazione)",
    "belirtilmemi|bahsedilmemi|açıklanmamı",
  ].join("|"),
  "i",
);

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?。！？])\s*|\n+/);
}

export function assertsAbsence(text: string): boolean {
  return sentences(text).some((s) => (DOCS_SUBJECT.test(s) && NEGATION.test(s)) || (MISSING_STATEMENT.test(s) && !CONDITIONAL.test(s)));
}

/** For a claim: its English rendering is checked when there is one, and a non-English claim that names the docs, or says a statement is missing, is caught too. */
export function claimAssertsAbsence(claim: { text: string; english?: string }, crossLanguage: boolean): boolean {
  if (assertsAbsence(claim.text)) return true;
  if (claim.english && assertsAbsence(claim.english)) return true;
  return crossLanguage && (DOCS_NATIVE.test(claim.text) || sentences(claim.text).some((s) => MISSING_STATEMENT_NATIVE.test(s)));
}

/** The replacement for a gaps sentence that asserted absence: what we could not find, not what the docs lack. */
export const COULD_NOT_FIND = "I couldn't find a direct answer to part of this in the pages I searched.";

/**
 * Rewrite a gaps note so it never asserts that the docs lack something:
 * offending sentences are replaced, once, by COULD_NOT_FIND.
 */
export function rewriteAbsence(text: string): string {
  const sentences = text.split(/(?<=[.!?])\s+/);
  let replaced = false;
  const out: string[] = [];
  for (const s of sentences) {
    if (!assertsAbsence(s)) out.push(s);
    else if (!replaced) {
      out.push(COULD_NOT_FIND);
      replaced = true;
    }
  }
  return out.join(" ").trim();
}

export interface CheckedClaim extends ModelClaim {
  ok: boolean;
  /** Why it was dropped; empty when kept. */
  reason: string;
  passage?: PromptPassage;
}

/**
 * `crossLanguage`: the claim is written in another language than the English
 * passage (the reader asked in Vietnamese, say), so the claim and its quote
 * share no words by design and the term-overlap test is skipped. The quote
 * itself must still be verbatim.
 */
/** Mysten products and their words: a `general` claim names none of them. */
const PRODUCT = /\b(sui|walrus|hashi|mysten|zklogin|deepbook|enoki|slush|suins|hbtc|ptbs?|programmable transactions?|nautilus)\b/i;
/** Product names that are also ordinary words ("move the file", "seal the bag"): only as names. */
const PRODUCT_NAMES = /\b(Seal|Rooms|Helm|Kiosk|WAL|SUI)\b|(?<!^|[.!?:]\s)\bMove\b/;

/** Names a reader's or the docs' code would use whatever the platform: never checked against the passages. */
const COMMON = new Set("console log error warn info expect describe it test before after beforeEach afterEach assert assert_eq toEqual toBe toBeDefined toThrow then catch finally async await resolve reject Promise JSON parse stringify map filter reduce forEach find some every push pop slice splice concat join split trim length toString valueOf require import export from return const let var new Error Math floor ceil round min max abs Number String Object Array Boolean Buffer from alloc process env exit fetch main run setTimeout Date now keys values entries includes indexOf replace toLowerCase toUpperCase padStart startsWith endsWith Set Map has get set delete add size BigInt".split(" "));

/**
 * The Mysten-specific names in a built claim's code that appear in neither the passages nor the question:
 * Move paths (a::b, a::b::c), @mysten packages, sui/walrus/site-builder/seal commands and their flags,
 * and snake_case or camelCase calls the code does not define itself. Empty when every name is sourced.
 */
export function unsourcedNames(text: string, sources: string, corpus = ""): string[] {
  const code = [...text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)].map((m) => m[1]).join("\n") + "\n" + [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]).join("\n");
  if (!code.trim()) return [];
  const src = sources.toLowerCase();
  // A name the retrieved pages don't have may still be documented: `corpus` is the whole site index's text, lower-cased
  // (sui::coin::mint_for_testing is in the framework reference whether or not that page was retrieved). An invented
  // name is in neither.
  const has = (x: string) => src.includes(x.toLowerCase()) || (!!corpus && corpus.includes(x.toLowerCase()));
  const defined = new Set([...code.matchAll(/\b(?:fun|function|const|let|struct|class|module|def|fn)\s+(?:mut\s+)?([A-Za-z_][\w]*)/g)].map((m) => m[1]));
  const out = new Set<string>();
  for (const m of code.matchAll(/\b[A-Za-z_]\w*(?:::[A-Za-z_]\w*)+/g)) {
    const parts = m[0].split("::");
    const tail = parts.slice(-2).join("::");
    if (!has(m[0]) && !has(tail) && !defined.has(parts.at(-1)!)) out.add(m[0]);
  }
  for (const m of code.matchAll(/@mysten\/[\w./-]+/g)) if (!has(m[0])) out.add(m[0]);
  for (const line of code.split("\n")) {
    const cmd = /^\s*\$?\s*((?:sui|walrus|site-builder|seal|suiup)(?:\s+[a-z][\w-]*){0,2})/.exec(line);
    if (cmd && !has(cmd[1].replace(/\s+/g, " ").trim())) out.add(cmd[1].trim());
    if (cmd) for (const f of line.matchAll(/(?:^|\s)(--[a-z][\w-]*)/g)) if (!has(f[1])) out.add(f[1]);
  }
  for (const m of code.matchAll(/\b([a-z][a-z0-9]*(?:_[a-z0-9]+)+|[a-z]+(?:[A-Z][a-z0-9]+)+)\s*(?:<[^>]*>)?\s*\(/g)) {
    const name = m[1];
    if (!COMMON.has(name) && !defined.has(name) && !has(name)) out.add(name);
  }
  return [...out];
}

/**
 * A section heading and nothing else ("## Two-step transfer", "### Gotchas"): structure, not a fact. With no
 * digits, since a number in a heading would be a claim the heading alone can't carry.
 */
export function isHeadingOnly(text: string): boolean {
  return /^#{2,4} [^\n\d]{1,80}$/.test(text.trim());
}

/** The numbers a claim states ("390", "12.8", "5,000"), as written without separators. */
export function numbersIn(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*(?:\.\d+)?/g)].map((m) => m[0].replace(/,/g, "")).filter((n) => n.length > 1 || Number(n) > 9);
}

export function checkClaim(claim: ModelClaim, passages: Map<string, PromptPassage>, opts: { crossLanguage?: boolean; composed?: boolean; sources?: string; corpus?: string } = {}): CheckedClaim {
  // A bottom line, verdict or comparison drawn from facts the passages give: it may name the products, but every number
  // in it must be one the passages (or the question) state, so it adds no new figure.
  if (opts.composed && claim.support === "summary") {
    if (claimAssertsAbsence(claim, !!opts.crossLanguage)) return { ...claim, ok: false, reason: "says what the docs contain or lack, which a handful of passages cannot show" };
    const src = (opts.sources ?? "").replace(/,/g, "");
    const unsourced = numbersIn(claim.text).filter((n) => !src.includes(n));
    if (unsourced.length) return { ...claim, ok: false, reason: `summary states a number no passage gives: ${unsourced.slice(0, 3).join(", ")}` };
    return { ...claim, ok: true, reason: "" };
  }
  // The composed style's claims that rest on no quote (prompt.ts, ANSWER_SYSTEM_COMPOSED).
  if (opts.composed && claim.support === "general") {
    if (isHeadingOnly(claim.text)) return { ...claim, ok: true, reason: "" };
    if (claimAssertsAbsence(claim, !!opts.crossLanguage)) return { ...claim, ok: false, reason: "says what the docs contain or lack, which a handful of passages cannot show" };
    if (PRODUCT.test(claim.english || claim.text) || PRODUCT_NAMES.test(claim.english || claim.text)) return { ...claim, ok: false, reason: "a general claim names a Mysten product, whose facts need a passage" };
    return { ...claim, ok: true, reason: "" };
  }
  if (opts.composed && claim.support === "built") {
    const p = passages.get(claim.passage_id.trim().toUpperCase());
    if (!p) return { ...claim, ok: false, reason: `built claim cites ${claim.passage_id || "no passage"}, which was not supplied` };
    const missing = unsourcedNames(claim.text, opts.sources ?? "", opts.corpus);
    if (missing.length) return { ...claim, ok: false, reason: `built code uses names in no passage or the question: ${missing.slice(0, 5).join(", ")}`, passage: p };
    // A quote, when given, must still be real; an empty one is allowed for built claims.
    if (claim.quote.trim() && !quoteIn(claim.quote, p.passage.text)) return { ...claim, quote: "", ok: true, reason: "", passage: p };
    return { ...claim, ok: true, reason: "", passage: p };
  }
  const ref = claim.passage_id.trim().toUpperCase();
  const p = passages.get(ref);
  if (!p) return { ...claim, ok: false, reason: `cites ${claim.passage_id || "no passage"}, which was not supplied` };
  if (claimAssertsAbsence(claim, !!opts.crossLanguage)) return { ...claim, ok: false, reason: "says what the docs contain or lack, which a handful of passages cannot show", passage: p };
  const quoteFails = normalize(claim.quote).length < MIN_QUOTE_CHARS ? `quote from ${ref} is too short to check` : !quoteIn(claim.quote, p.passage.text) ? `quote not found in ${ref}` : "";
  // A table or a list of several items carries several facts on one quote: every number in it must be one the
  // passages (or the question) state.
  const multi = /^\|.*\|\s*$/m.test(claim.text) || (claim.text.match(/^\s*([-*]|\d+\.)\s/gm)?.length ?? 0) > 1;
  if (!quoteFails && opts.composed && multi) {
    const src = (opts.sources ?? "").replace(/,/g, "");
    const unsourced = numbersIn(claim.text).filter((x) => !src.includes(x));
    if (unsourced.length) return { ...claim, ok: false, reason: `a table or list states a number no passage gives: ${unsourced.slice(0, 3).join(", ")}`, passage: p };
  }
  if (quoteFails) {
    // A code block from the docs whose quote is a short line (`first: 50`) is checked as built code is: every
    // Mysten name in it must be documented. Dropping it left its lead-in ("Example query:") with nothing after it.
    if (opts.composed && /```/.test(claim.text) && !unsourcedNames(claim.text, opts.sources ?? "", opts.corpus).length) return { ...claim, quote: "", ok: true, reason: "", passage: p };
    return { ...claim, ok: false, reason: quoteFails, passage: p };
  }
  // A real quote under an unrelated claim is still an unsupported claim. One
  // shared content word is a low bar, and meant to be: it only catches the
  // model citing whatever sentence was handy.
  const claimWords = new Set(tokenize(claim.text));
  if (!opts.crossLanguage && claimWords.size && !tokenize(claim.quote).some((w) => claimWords.has(w))) {
    return { ...claim, ok: false, reason: `quote from ${ref} shares no terms with the claim`, passage: p };
  }
  return { ...claim, ok: true, reason: "", passage: p };
}

export interface CheckSummary {
  kept: CheckedClaim[];
  dropped: CheckedClaim[];
  uncertain: boolean;
  reasons: string[];
}

/**
 * Decide whether the checked answer as a whole should be flagged. Flagged
 * answers are still shown (with whatever survived), marked as uncertain, and
 * counted the way Kapa's `is_uncertain` was: the reader did not get a full
 * answer from the docs.
 */
/** Whether a claim's text is a block the reader sees on its own: code, a list or a table. */
function isBlock(text: string): boolean {
  return /^(```|[-*] |\d+\. |\|)/.test(text.trim());
}

/**
 * Claims that introduce a block ("Example query that filters by event type:") whose block was dropped: a lone
 * lead-in goes, and a longer claim ending in a colon ends in a full stop instead.
 */
export function withoutDanglingLeadIns(kept: CheckedClaim[]): CheckedClaim[] {
  const out: CheckedClaim[] = [];
  kept.forEach((c, i) => {
    const text = c.text.trim();
    if (!text.endsWith(":") || isBlock(text) || (i + 1 < kept.length && isBlock(kept[i + 1].text))) return void out.push(c);
    if (!/[.!?]\s/.test(text.slice(0, -1))) return;
    out.push({ ...c, text: `${text.slice(0, -1)}.` });
  });
  return out;
}

export function summarize(checked: CheckedClaim[], kind: AnswerKind, gaps: string, maxDroppedShare: number): CheckSummary {
  const kept = withoutDanglingLeadIns(checked.filter((c) => c.ok));
  const dropped = checked.filter((c) => !c.ok);
  const reasons: string[] = [];
  let uncertain = false;
  if (kind === "conversational") return { kept, dropped, uncertain: false, reasons: ["conversational message, not a docs question"] };
  if (kind === "out_of_scope") return { kept, dropped, uncertain: true, reasons: ["out of scope for the docs"] };
  if (kind === "not_covered") {
    reasons.push("the docs passages do not cover the question");
    uncertain = true;
  }
  if (kind === "partial") {
    reasons.push(`partly covered${gaps.trim() ? `: ${gaps.trim()}` : ""}`);
    uncertain = true;
  }
  if (kind === "answer" && !checked.length) {
    reasons.push("the model gave no claims");
    uncertain = true;
  }
  if (checked.length && !kept.length) {
    reasons.push(`all ${checked.length} claims failed the quote check`);
    uncertain = true;
  } else if (checked.length && dropped.length / checked.length > maxDroppedShare) {
    reasons.push(`${dropped.length} of ${checked.length} claims failed the quote check`);
    uncertain = true;
  }
  for (const d of dropped) reasons.push(`dropped claim: ${d.reason}`);
  return { kept, dropped, uncertain, reasons };
}

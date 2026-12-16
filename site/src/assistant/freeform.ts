/**
 * The free-form answer style (ASSISTANT_ANSWER_STYLE=freeform, 11 December 2026): write, then verify.
 *
 * The quoted and composed styles have the model write its answer as a list of claims, each carrying a quote. Readers
 * judged those answers thin and choppy against Kapa's (prefer ours 14 to 18% on Sui, 11 December): the format, not
 * the facts, was losing. Here the model writes the answer as a developer would, in Markdown, marking the passages it
 * used with [P3]. A second call reads the answer piece by piece (a paragraph, a list item, a code block, a heading)
 * and says, for each, which passage supports it, with a sentence copied from that passage, or that it states no Mysten
 * product fact, or that nothing supports it. The pieces then go through the same checks as composed claims
 * (claims.ts): the quote must be in the passage, a summary's numbers must be in the passages, code may name only
 * documented APIs. What fails is left out. So the reader gets a written answer and keeps the guarantee that every
 * product fact shown was checked against a passage.
 */
import type { ModelClient, ModelUsage } from "./model";
import { ANSWER_KINDS, ANSWER_SYSTEM_HEAD, QUESTION_TYPES, type AnswerKind, type ModelAnswer, type ModelClaim, type PromptPassage, type QuestionType } from "./prompt";

const FREEFORM_RULES = `- Write the answer the way a senior engineer on the team would answer a colleague, in Markdown: the bottom line first (in bold when it is a yes, no or verdict), then what the reader needs to act on it. Use a numbered list for steps, a bulleted list for options or patterns (a bold label on each), code blocks for code and commands, a table when comparing several things on the same points, and short "## " headings when the answer has two or more parts. Close with the one gotcha or next step that matters. A full answer to a real question is usually 150 to 450 words; a quick fact can be shorter. Never recap what the reader pasted or asked, and don't pad.
- Cover the whole question. When the passages document several ways to do something (patterns, options, tools, commands), give each one, not only the first. How-to and code questions get a complete, runnable example built from the documented APIs: imports, the call, what it returns. Pasted code to check, test or fix gets the checked, tested or fixed code.
- Every fact about Sui, Walrus, Move, Seal, Hashi, the SDKs or anything else of Mysten Labs (behavior, numbers, APIs, commands, plans) must come from the passages. Put the passage's id in brackets right after the sentence, list item or code block that uses it, like [P3] or [P2][P5]. Code may use only functions, modules, types, commands and flags that appear in the passages or the reader's question. General software knowledge (how to structure a test, what a cursor is) needs no passage. Arithmetic on the passages' numbers is fine when you show it.
- Each paragraph, list item and code block is checked on its own against the passages you marked, and anything they don't support is removed. So keep each one self-contained and mark it.
- A follow-up ("ok", "and testnet?", "but word", a pasted result) continues the earlier conversation: do what the reader now wants in that context. Only a message with no meaning even in context is conversational.
- A message that mixes an out-of-scope part (price, investment advice, market predictions) with a docs question: say in one sentence you can't help with the out-of-scope part, then answer the rest fully, as kind answer. kind out_of_scope is only for a message with no docs question in it.
- Comparisons with other chains or products: give Sui's (or Walrus's) side from the passages, the other side from passages that describe it (a blog post may) or as well-known general background without figures, and a bottom line on what depends on the workload.
- A bare topic ("Game", "Staking") asks for an overview: what it is on the platform, the main ways to use it, where to start.
- Reply in the language the question is written in; keep code, identifiers and commands as they are. Never mention passages, ids or quotes in the text the reader sees, other than the [P#] markers.
- Messages that are not questions get kind conversational, and questions documentation should not answer (price predictions, investment advice, airdrops, disputes about someone's funds) get kind out_of_scope: for both, put a one or two sentence reply in message and leave answer empty.
- Earlier turns, when given, are context for what the question refers to, not a source. The reader's page, when given, is what "this page" and "here" mean.`;

export const FREEFORM_SYSTEM = `${ANSWER_SYSTEM_HEAD()}${FREEFORM_RULES}`;

export const FREEFORM_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["language", "core_ask", "question_type", "kind", "core_answered", "answer", "missing", "related_passage_ids", "message"],
  properties: {
    language: { type: "string", description: "ISO 639-1 code of the question's language" },
    core_ask: { type: "string", description: "In English, one line: what the asker fundamentally needs" },
    question_type: { type: "string", enum: [...QUESTION_TYPES] },
    kind: { type: "string", enum: [...ANSWER_KINDS] },
    core_answered: { type: "boolean" },
    answer: { type: "string", description: "The answer in Markdown, with [P#] markers after what each passage supports. Empty for conversational and out_of_scope." },
    missing: { type: "array", items: { type: "string" }, description: "In English, parts of the question the passages don't cover" },
    related_passage_ids: { type: "array", items: { type: "string" } },
    message: { type: "string", description: "conversational and out_of_scope only: the short reply" },
  },
} as const;

export const VERIFY_VERDICTS = ["supported", "general", "unsupported"] as const;
export type VerifyVerdict = (typeof VERIFY_VERDICTS)[number];

export const VERIFY_SYSTEM = `You check a documentation assistant's answer against the documentation passages it was written from, one piece at a time. For each numbered piece (a paragraph, list item, code block or heading), decide:

- supported: every fact in it about Sui, Walrus, Move, Seal, Hashi, the SDKs or anything else of Mysten Labs is stated by the passages, in other words if need be. Give the id of the passage that carries its main fact in passage_id, and copy into quote one sentence or code line from that passage, character for character, that shows it. For a code block, the passage that documents the main API it uses, and a line from it.
- general: it states no Mysten product fact of its own: a heading, a transition, general software knowledge, advice, or a bottom line or comparison that only restates facts other pieces state. passage_id and quote empty.
- unsupported: it states a Mysten product fact that no passage supports, or one that contradicts a passage. passage_id and quote empty.

Judge only against the passages, not what you know. The [P#] markers are the writer's claims about its sources; check them, don't trust them. A piece in another language is checked by its meaning.`;

export const VERIFY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["pieces"],
  properties: {
    pieces: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["n", "verdict", "passage_id", "quote"],
        properties: {
          n: { type: "integer" },
          verdict: { type: "string", enum: [...VERIFY_VERDICTS] },
          passage_id: { type: "string" },
          quote: { type: "string" },
        },
      },
    },
  },
} as const;

/** A piece of the answer as the reader will see it, with the passage ids its [P#] markers named. */
export interface Piece {
  text: string;
  markers: string[];
  /** A list item following a list item: rendered on the next line, not after a blank line. */
  listCont: boolean;
}

const MARKER = /\s*\[(P\d+)\](?:\s*\[(P\d+)\])*/g;

/** The Markdown answer cut into pieces: code blocks and tables whole, headings, list items, paragraphs. */
export function pieces(markdown: string): Piece[] {
  const out: Piece[] = [];
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  let buf: string[] = [];
  let kind: "para" | "item" | null = null;
  const push = (text: string, k: "para" | "item" | "block" | "heading") => {
    const markers = [...text.matchAll(/\[(P\d+)\]/g)].map((m) => m[1]);
    const clean = text.replace(MARKER, "").replace(/[ \t]+$/gm, "").trim();
    if (!clean) return;
    const prev = out.at(-1);
    out.push({ text: clean, markers: [...new Set(markers)], listCont: k === "item" && !!prev && /^([-*] |\d+\. )/.test(prev.text) });
  };
  const flush = () => {
    if (buf.length) push(buf.join("\n"), kind === "item" ? "item" : "para");
    buf = [];
    kind = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      flush();
      const block = [line];
      while (++i < lines.length) { block.push(lines[i]); if (/^\s*```\s*$/.test(lines[i])) break; }
      // A marker on the line after a code block belongs to it.
      if (i + 1 < lines.length && /^\s*(\[P\d+\]\s*)+$/.test(lines[i + 1])) block.push(lines[++i]);
      push(block.join("\n"), "block");
      continue;
    }
    if (/^\s*\|/.test(line)) {
      flush();
      const table = [line];
      while (i + 1 < lines.length && /^\s*\|/.test(lines[i + 1])) table.push(lines[++i]);
      push(table.join("\n"), "block");
      continue;
    }
    if (/^#{1,6}\s/.test(line)) { flush(); push(line, "heading"); continue; }
    if (/^\s*([-*]|\d+\.)\s+/.test(line) && !/^\s{2,}/.test(line)) { flush(); buf = [line]; kind = "item"; continue; }
    if (!line.trim()) { flush(); continue; }
    buf.push(line);
    kind ??= "para";
  }
  flush();
  return out;
}

export interface VerifyResult { claims: ModelClaim[]; usage: ModelUsage | null; model: string }

/**
 * Check the pieces against the passages and turn them into claims for claims.ts: supported prose becomes a docs
 * claim with the verifier's quote, supported code a built claim, general a summary claim (product names allowed,
 * every number must be in the passages), unsupported a claim with no passage, which the check drops.
 */
export async function verifyPieces(model: ModelClient, siteLabel: string, question: string, ps: Piece[], passages: PromptPassage[]): Promise<VerifyResult> {
  if (!ps.length) return { claims: [], usage: null, model: model.model };
  const docs = passages.map(({ ref, passage: p }) => `<passage id="${ref}" page="${p.title.replace(/"/g, "'")}">\n${p.text}\n</passage>`).join("\n\n");
  const numbered = ps.map((p, i) => `<piece n="${i + 1}"${p.markers.length ? ` marked="${p.markers.join(" ")}"` : ""}>\n${p.text}\n</piece>`).join("\n\n");
  const res = await model.generate({
    purpose: "grade",
    system: VERIFY_SYSTEM,
    user: `Documentation: ${siteLabel}\n\n<passages>\n${docs}\n</passages>\n\n<question>\n${question}\n</question>\n\n<answer_pieces>\n${numbered}\n</answer_pieces>`,
    schema: VERIFY_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 8000,
    meta: { verify: true, pieces: ps.map((p) => p.text), passages: passages.map((p) => ({ ref: p.ref, text: p.passage.text })) },
  });
  let verdicts: Array<{ n: number; verdict: VerifyVerdict; passage_id: string; quote: string }> = [];
  try { verdicts = (JSON.parse(res.text) as { pieces?: typeof verdicts }).pieces ?? []; } catch { /* every piece unverified, below */ }
  const byN = new Map(verdicts.map((v) => [v.n, v]));
  const claims = ps.map((p, i): ModelClaim => {
    const v = byN.get(i + 1);
    const base: ModelClaim = { text: p.text, english: p.text, continues: false, listCont: p.listCont, passage_id: "", quote: "" };
    if (!v || v.verdict === "unsupported") return { ...base, support: "docs", passage_id: "", quote: "" };
    if (v.verdict === "general") return { ...base, support: "summary", passage_id: "", quote: "" };
    const isCode = /^```/.test(p.text);
    return { ...base, support: isCode ? "built" : "docs", passage_id: v.passage_id || p.markers[0] || "", quote: v.quote ?? "" };
  });
  return { claims, usage: res.usage, model: res.model };
}

/** The writer's reply as the claim pipeline reads it; the claims come from verifyPieces. */
export function parseFreeform(text: string): (Omit<ModelAnswer, "claims"> & { answer: string }) | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    const kind = ANSWER_KINDS.includes(v.kind as AnswerKind) ? (v.kind as AnswerKind) : "answer";
    return {
      language: typeof v.language === "string" ? v.language.toLowerCase() : "",
      questionType: QUESTION_TYPES.includes(v.question_type as QuestionType) ? (v.question_type as QuestionType) : "other",
      coreAsk: typeof v.core_ask === "string" ? v.core_ask.trim() : "",
      coreAnswered: typeof v.core_answered === "boolean" ? v.core_answered : kind === "answer",
      kind,
      gaps: Array.isArray(v.missing) ? (v.missing as unknown[]).filter((x): x is string => typeof x === "string").join("; ") : "",
      related: Array.isArray(v.related_passage_ids) ? (v.related_passage_ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 3) : [],
      message: typeof v.message === "string" ? v.message : "",
      answer: typeof v.answer === "string" ? v.answer : "",
    };
  } catch {
    return null;
  }
}

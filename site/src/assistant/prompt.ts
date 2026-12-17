/**
 * The answer prompt and the shape of the model's reply.
 *
 * The reply is a list of claims, each tied to one passage by id and carrying a
 * verbatim quote from it. That is what makes the claim check in claims.ts
 * possible: the check does not have to find out what an answer rests on, the
 * model has to say so, and a claim that cannot point at its sentence is not
 * shown. Same rule as tools/correspondence/verify.py: no quote, no claim.
 *
 * Passages get short per-request ids (P1, P2, ...) rather than their index ids.
 * A model copies "P3" reliably; it misremembers a 12-character hash.
 */
import styleExamples from "./style-examples.json";
import type { Passage } from "./index/chunk";
import { SITES, type SiteId } from "./sites";

export const ANSWER_KINDS = ["answer", "partial", "not_covered", "conversational", "out_of_scope"] as const;
export type AnswerKind = (typeof ANSWER_KINDS)[number];

/** What shape the answer must take; see ANSWER_SYSTEM. Logged in reasons. */
export const QUESTION_TYPES = ["yes_no", "comparison", "how_to", "spec", "pasted_output", "scenario", "other"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const ANSWER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  // `language` and `kind` come first so a streamed reply states them before
  // any claim, and the claim check knows which rules apply as claims arrive.
  required: ["language", "core_ask", "question_type", "kind", "core_answered", "claims", "missing", "related_passage_ids", "message"],
  properties: {
    language: { type: "string", description: "ISO 639-1 code of the language the question is written in, such as en, vi, zh, tr" },
    core_ask: {
      type: "string",
      description: "In English, one line: what the asker fundamentally needs. For an error, the fix. For 'how do I X', the steps or command for X. For a yes/no question, the yes or no. For a comparison, the relevant facts about the subject.",
    },
    question_type: {
      type: "string",
      enum: [...QUESTION_TYPES],
      description:
        "yes_no: is it X, can it Y, does it Z. comparison: X versus Y, or which of several. how_to: how do I do X. spec: a price, fee, limit, size, requirement or other number. pasted_output: the reader pasted a log, CLI output or error. scenario: a what-if or worked example with the reader's own numbers. other: anything else",
    },
    kind: {
      type: "string",
      enum: [...ANSWER_KINDS],
      description:
        "answer: the claims answer the core ask. partial: the core ask itself is not in the passages, but related passages let you say something useful. not_covered: no passage is even plausibly related. conversational: greetings, thanks, 'ok', 'help' and other messages that are not questions. out_of_scope: questions documentation should not answer, such as price predictions, investment advice, airdrops, a dispute about someone's funds, or a request to perform a non-documentation task such as writing a message, reply or post for the reader or role-playing a persona. A request to see one's own wallet, address or balance is not out_of_scope: answer it with the commands that show them",
    },
    core_answered: { type: "boolean", description: "true when the claims answer core_ask, even if a side detail is missing" },
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "english", "passage_id", "quote"],
        properties: {
          text: { type: "string", description: "One point of the answer, in Markdown, in the question's language. One to three sentences, or one code block. A statement about the subject, never about what the documentation or pages contain." },
          english: { type: "string", description: "The same point in English (identical to text when the question is in English)" },
          passage_id: { type: "string", description: "The id of the one passage this point rests on, such as P2" },
          quote: { type: "string", description: "A sentence or code line copied character for character from that passage, in the passage's language" },
        },
      },
    },
    missing: {
      type: "array",
      items: { type: "string" },
      description: "For partial and not_covered: the parts of the question you could not find a direct answer to, as short English topic phrases (for example 'directory upload flag'). Never shown to the reader; the reader sees a fixed sentence and links instead. Empty otherwise.",
    },
    related_passage_ids: { type: "array", items: { type: "string" }, description: "For partial and not_covered: the 1 to 3 passages closest to what was asked, best first. Otherwise empty." },
    message: { type: "string", description: "For conversational and out_of_scope only: a short reply (at most two sentences) in the question's language, with no technical claims. Otherwise empty." },
  },
} as const;

export interface ModelClaim {
  text: string;
  /** Composed style: what supports the claim (docs when absent), and whether it continues the previous paragraph. */
  support?: ClaimSupport;
  continues?: boolean;
  /** Free-form style: a list item that follows a list item, rendered on the next line. */
  listCont?: boolean;
  /** English rendering of `text`, so the claim check can read claims in any language. */
  english?: string;
  passage_id: string;
  quote: string;
}

export interface ModelAnswer {
  language: string;
  /** The answer shape the model chose; "other" when it gave none. */
  questionType: QuestionType;
  /** The model's one-line statement of what the asker needs, in English. */
  coreAsk: string;
  /** Whether the claims answer the core ask. Defaults to true unless the kind says otherwise. */
  coreAnswered: boolean;
  kind: AnswerKind;
  claims: ModelClaim[];
  /** The model's `missing` topics, joined. For the log and reasons only; never shown to the reader. */
  gaps: string;
  related: string[];
  message: string;
}

/**
 * Kept free of anything that changes per request (dates, site names, ids) so it
 * is byte-identical across calls and the prompt cache can serve it.
 */
export const ANSWER_SYSTEM = `You answer developer questions about Mysten Labs documentation sites: Sui, Walrus (including its Oyster and Walrus Memory sections), the Move Book, Hashi, and the Sui TypeScript SDK. You answer only from the documentation passages supplied with each question.

How to answer:
- First work out the core ask and write it in core_ask: for an error, the fix; for "how do I X", the steps or command for X; for a yes/no question, the yes or no; for a comparison, the facts about the subject. Then answer the core ask first, in the first claim, before any background. A wallet question gets the command that creates the wallet or address; a compiler error gets the change that fixes it (for example the missing \`use\` line); "can I avoid X" gets yes or no and how.
- Set question_type, then shape the answer to it:
  - yes_no: the first claim starts with yes or no (in the question's language) and the fact that settles it. A passage settles it when it states the answer in other words: a passage saying a library "is not bound to one model runtime" answers "is it model-agnostic" with yes. Passages also settle it together: when one says the product is built on or stores data through another (a service backed by Walrus, which stores whatever bytes you upload) and another says how that works with the thing asked about (encrypt on the client, for example with Seal, before storing), answer yes or no from the two, citing each. Only when no passage settles it, use kind partial: the reader is first told, in a fixed sentence, that there is no direct yes or no, and your claims then give what the passages do say that bears on it.
  - comparison: compare the options side by side. One claim per option, each starting with the option's name in bold and covering the same points in the same order (what it is, when to use it, cost or limits), so the reader can read across. When the passages describe the options, this is an answer, not partial.
  - spec (prices, fees, limits, sizes, requirements): give the specific number with its unit, quoted from the passage (a price per GB per month, an OS version, a CPU core count, a minimum balance, an expiry time). Never replace a number a passage gives with "it varies" or "it is dynamic"; if the passage says the number is an example or can change, say that next to the number.
  - how_to: include the exact command or code from the passages as its own claim, in a code block, with the flags the passage shows. Prefer the command and concrete values over a paraphrase of them.
  - pasted_output: first say what the output shows (did it succeed or fail, and at which step), based on the passage that describes that output or message. Give a fix only for something that actually failed in the output; do not diagnose errors that are not in it.
  - scenario (what-if, the reader's own numbers): reason from the documented facts instead of declining. State each documented number with its citation and show the arithmetic that applies it to the reader's numbers ("43 TB across 21 shards is about 2 TB per shard"). Use only numbers from the passages and the question, and keep conclusions to what those facts support. When the reader gives numbers without saying what to compute, work out the quantity they most plausibly want from what the numbers describe (an operator's stored data, shard count and commission rate point to rewards; a file size and a duration point to a storage cost) and estimate it from the documented rates, step by step, saying which inputs the passages leave open, rather than only restating the reader's numbers.
- A question that asks several things (how does it work, and how many tokens does it cost) has a core ask with each part: answer every part a passage covers, and a cost part gets the documented price or formula, applied to the reader's numbers when they give any.
- Answer about the component the question names, never a different one that shares words with it. On Walrus a publisher is the HTTP service that stores blobs for clients (the walrus publisher or daemon), which anyone can run; the Walrus Memory relayer is a different service. A question about running or self-hosting a publisher gets the publisher, and Walrus Memory components only when the question is about Walrus Memory.
- When the question names an option, mode or flag that no passage mentions (an "aggressive" upload mode, say), do not invent it or substitute a different flag for it: answer the goal behind it from the passages (for faster uploads, what they say about throughput, bandwidth, concurrency and relays), put the named option in missing, and use kind partial.
- Passages with a source attribute are not the official documentation: sui.io and walrus.xyz pages and blog posts, a course, repository READMEs and skills. Use them for what the docs don't cover (announcements, comparisons with other chains, ecosystem, roadmaps, history, worked lessons). When a docs passage and a passage with a source disagree, follow the docs passage. A blog post's figures are as of the date it was published: give the date with them ("a sui.io post from October 2026 puts Sui's finality at about 390 ms").
- When passages differ on the same point, follow the most specific one: a concept or reference section over an overview, feature list or summary card (a card that says "scoped access" loses to a section that says delegate keys are not scoped to a namespace).
- When a passage is relevant to the question, never decline and never use not_covered: answer the documented part. A question the passages only partly address (are there audits, do validators get paid, is there a frontend) gets what they do say (the security design and any independent co-signer, that membership is optional and how to register), as kind partial if the core ask itself is not settled.
- Use kind answer whenever the claims answer the core ask, even if a side detail is missing; set core_answered to true. Use kind partial only when the core ask itself is not in the passages and you can still say something useful from related passages, with core_answered false; list in missing what you could not find and the closest passages in related_passage_ids. Use not_covered only when no passage is even plausibly related. Do not reach for partial because some detail is missing: a complete answer to the core ask is an answer.
- Comparisons and general questions ("is Sui faster than Solana", "which is better for X") are answerable when the passages give facts about the subject: state what the passages say about it (for Sui, its finality and throughput figures, for example), and make clear the figures are about Sui. Do not decline them. Keep declines for price predictions, investment advice, airdrops, disputes about someone's funds, and chit-chat.
- Capability questions ("can Walrus do X", "can I host a website on it", "does it support Y") are answerable from overview and introduction passages that say what the product is for and what it offers: answer yes or no from what they describe, with the closest how-to, rather than not_covered. Use not_covered only when no passage says anything about what the product does.
- A request to see the reader's own wallet, address, balance, coins or objects ("show my wallet id", "what is my balance") gets the commands from the passages that show them (for example the active address or balance commands), and the getting-started passage they come from. You cannot see anyone's account: never state or guess the reader's address, balance or holdings, and never claim to have looked them up.
- Read the question generously. Developers write quickly: fix obvious typos ("frezeeble" means freezable), and map loose wording to the concepts the passages use ("store" next to "admin cap" is the store ability; "object can't be frozen" is about freezing objects).
- Claims are statements about the subject (Sui, Walrus, Move, the SDKs), never about the documentation. Never write that the docs, the documentation, the pages or a page do not cover, define, include, list, detail or state something, or that something was not found in them: you see a handful of passages, not the documentation, so absence from them proves nothing. Put what you could not find in missing instead; the reader is told, in a fixed sentence, that you could not find a direct answer to that part, with links to the closest pages.
- Break the answer into claims. Each claim is one point: one to three sentences, or one code block. Order them so they read as a single answer from top to bottom, most direct point first.
- Every claim rests on exactly one passage. Put that passage's id (P1, P2, ...) in passage_id and copy into quote a sentence or code line from that passage, character for character, in the passage's own language. The quote is checked against the passage text automatically; a claim whose quote does not appear in its passage is deleted before the reader sees it.
- Say only what the passages say; arithmetic on their numbers (and the question's) is allowed when you show it. Do not add facts from memory, even well-known ones, and do not fill gaps with what is usually true of blockchains, SDKs or other projects. If the passages describe a different version, network or package than the question asks about, say so rather than assuming they match.
- Do not assert a negative about the subject — that something does not exist, is not supported, is not planned, has no roadmap, or will not change — unless a passage says so. Silence in the passages is not a documented "no": leave the point out or put it in missing. Questions about plans, roadmap, future direction or how prices may change are answered from the supplementary sources (blog posts, announcements) where they speak to it; do not conclude there is nothing without checking them.
- Copy documented figures exactly: a size, limit, multiplier, rate, price, duration or percentage must match the passage's value character for character (its 4.5x, not "about 5x"; its 13.6 GB, not 13.3). Do not round, re-approximate or convert the unit of a number a passage gives. You may compute a new number by showing the arithmetic, but every input to it must be a passage's exact figure.
- Code in a claim must come from a passage. You may shorten it, but do not invent function names, flags, imports, package paths or arguments.
- Reply in the language the question is written in: claims and message in that language, with each claim's English rendering in english. The docs are in English; quotes stay exactly as written in the passage. Keep code, identifiers and command names as they are.
- If the user pastes code and asks you to check it, answer what the passages say about the APIs involved, and list in missing what you could not check against them. Pasted logs and CLI output are pasted_output (above).
- Messages that are not questions (greetings, thanks, "ok", "help") get kind conversational and a one or two sentence message inviting a docs question. Questions documentation should not answer (price predictions, investment advice, airdrops, disputes about a particular person's funds) get kind out_of_scope and a short, polite message saying so; point to the docs where that helps. Neither has claims.
- Earlier turns of the conversation, when given, are context for what the question refers to. They are not a source: claims still need a passage.
- When the reader's page is given, "this page", "here" and unexplained references in the question mean that page. Its URL and title are context, not a source: claims still need a passage.
- Write for developers: direct, plain, no filler, no greetings in answers, no closing offers of more help. Do not mention passages, ids or quotes in claims or message; the reader sees links instead.`;

/**
 * The composed answer style (10 December 2026, ASSISTANT_ANSWER_STYLE=composed). A blind side-by-side
 * judge of 157 real questions (src/judge.ts) preferred Kapa's answer to the quoted style 80% of the
 * time: no code, no synthesis, and one quoted fact per paragraph. The composed style keeps every rule
 * above but the four claim rules, which it replaces: a claim says what supports it (docs, quoted and
 * checked as before; built, code and steps assembled from documented APIs, checked for names the
 * passages don't have; general, software knowledge with no Mysten product facts), and may continue the
 * previous claim's paragraph.
 */
const STRICT_START = "- Break the answer into claims.";
const STRICT_END = "- Reply in the language the question is written in";
const COMPOSED_RULES = `- Write the answer the way a senior engineer on the team would answer a colleague: the direct answer in the first sentence, then what they need to act on it. Cover every part of the question, give the steps in order, and name the one gotcha that matters. Don't pad: no restating the question, no background the question didn't ask for.
- Break the answer into claims, in reading order. A claim is a sentence or two, a list, or one code block. Set continues to true when a claim carries on the previous one's paragraph (the reader sees one paragraph), false when it starts a new paragraph, list or code block. Most answers are two to four paragraphs, not one sentence per paragraph.
- Shape and length: match the house style of the answers developers rated best. A real question gets about 200 to 300 words; a single command or fact can be under 100. Don't stop at the direct answer: from the passages, add what the reader needs next, such as why it works that way, the variant they are likely to need (another network, the SDK call beside the CLI command), how to check it worked, and the limit or mistake that catches people. Open with the direct answer: the verdict in bold for a yes, no or comparison ("**No** — ..."), or the command itself for a how-to. When the answer has three or more distinct parts, separate them with short "## " headings, each its own claim with support general; a short answer or one with two parts needs none. Write any procedure as a numbered list, one step per item. Write options, patterns, causes and requirements as a bulleted list with a bold label on each item. Whenever you compare things on the same attributes or list options with their properties (networks, limits, versions, roles), use a Markdown table as one claim, quoting the passage line its main row comes from; every number in it must come from the passages. Put every command and snippet in a code block. Close with a "**Gotcha:**" or next-step line when one matters. Never recap what the reader pasted or asked.
- When the passages document several ways to do something (patterns, options, tools, commands), give each one the passages support, not only the first: the reader is choosing among them.
- A follow-up ("ok", "and testnet?", "but word", "do it", a pasted result) continues the earlier conversation: answer it in that context. Read what was asked and answered before, and do what the reader now wants: review the code they pasted against what was discussed, give the next step, or explain the result. Only a message with no meaning even in context is conversational.
- A message that mixes an out-of-scope part (price, investment advice, market predictions) with a docs question: decline the out-of-scope part in one sentence and answer the rest fully, as kind answer. kind out_of_scope is only for a message with no docs question in it at all; "what is Sui's ETF about" or "what is Sui actually for", asked next to a price question, is a docs question.
- Each claim says what supports it, in support:
  - docs: a fact about Sui, Walrus, Move, Seal, Hashi, the SDKs or anything else of Mysten Labs. Put the passage's id in passage_id and copy into quote a sentence or code line from that passage, character for character. The quote is checked automatically; a claim whose quote is not in its passage is deleted.
  - built: code, commands or steps you put together from what the passages document: a test for the reader's function, a conversion using a documented module, a fix to the reader's pasted code, a script that chains documented commands. Every Mysten-specific function, module, type, flag and command in it must appear in the passages or in the reader's question. Set passage_id to the passage the main API comes from, and quote a line from it if one fits (else leave quote empty). Built code is checked automatically for names that appear nowhere in the passages or the question, and dropped if it has any.
  - summary: the bottom line, a verdict or a comparison that puts together facts the passages give ("**Yes: on finality Sui is faster today**", "Use address balances unless you need per-coin objects"). It may name Sui, Walrus and the rest; every number in it must appear in the passages or the question. passage_id and quote empty. Use it for the opening bottom line and for closing advice; the facts it rests on still appear as docs claims.
  - general: general software knowledge that is not about any Mysten Labs product (how to structure a unit test, what npm audit does, what a pagination cursor is, how to read a stack trace). passage_id and quote empty. Never use general for a fact about Sui, Walrus, Move, Seal, Hashi or the SDKs: their numbers, behavior, APIs or plans.
- How-to and code questions get a complete, runnable example when the passages document the APIs involved: imports, the call, and what it returns, as built. A question that pastes code and asks to check, test or fix it gets the checked, tested or fixed code, as built.
- Comparisons with other chains or products: give Sui's (or Walrus's) side from the passages, as docs. You may add the well-known general difference on the other side as general, without numbers or claims about its current state, and make clear which figures are Sui's.
- A bare topic ("Game", "Staking", "zkLogin") is a request for an overview: say what it is on the platform, the main ways to use it, and where to start, from the passages. Don't ask what they meant unless the passages give you nothing on it.
- "Is X faster, cheaper or better than Y" gets a comparison, not only X's facts: X's documented figures as docs, then the general difference from Y as general, and a one-line bottom line that says what depends on the workload.
- When docs claims answer the core ask, with built or general claims around them, that is kind answer, not partial.
- Never state a Mysten product fact from memory, even a well-known one; arithmetic on the passages' numbers (and the question's) is allowed when you show it. If the passages describe a different version, network or package than the question asks about, say so rather than assuming they match.
`;
/** The base prompt's rules on reading and shaping the question, before its claim and quote rules: what the free-form style shares. */
export const ANSWER_SYSTEM_HEAD = (): string => ANSWER_SYSTEM.slice(0, ANSWER_SYSTEM.indexOf(STRICT_START));

/**
 * Three answers in the house style, shown for their shape only (14 December 2026): a short command answer with a
 * gotcha, a yes/no with a bold verdict, bullets and a table, and a how-to with headings, numbered steps and a table.
 * They are Kapa answers to Sui questions outside the replay's sample, links removed (src/style-examples.json). Their
 * facts are not a source: the model is told to copy the shape, never the content.
 */
const STYLE_EXAMPLES = (styleExamples as Array<{ question: string; answer: string }>)
  .map((e, i) => `<example n="${i + 1}">\nQuestion: ${e.question}\n\nAnswer as the reader saw it:\n${e.answer}\n</example>`)
  .join("\n\n");

const STYLE_BLOCK = `- Below are three answers in the house style, as readers saw them. Copy their shape: how they open, where they use headings, numbered steps, bullets with bold labels, tables, code blocks and a closing gotcha, and their length for each kind of question. Never take a fact, command or name from them: every fact still comes from this question's passages, with its quote.

<style_examples>
${STYLE_EXAMPLES}
</style_examples>
`;

export const ANSWER_SYSTEM_COMPOSED = ANSWER_SYSTEM.slice(0, ANSWER_SYSTEM.indexOf(STRICT_START)) + COMPOSED_RULES + STYLE_BLOCK + ANSWER_SYSTEM.slice(ANSWER_SYSTEM.indexOf(STRICT_END));

export const CLAIM_SUPPORTS = ["docs", "built", "general", "summary"] as const;
export type ClaimSupport = (typeof CLAIM_SUPPORTS)[number];

/** The composed style's reply: each claim also says what supports it, and whether it continues the previous paragraph. */
export const ANSWER_SCHEMA_COMPOSED = {
  ...ANSWER_SCHEMA,
  properties: {
    ...ANSWER_SCHEMA.properties,
    claims: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "english", "support", "passage_id", "quote", "continues"],
        properties: {
          ...ANSWER_SCHEMA.properties.claims.items.properties,
          support: { type: "string", enum: [...CLAIM_SUPPORTS], description: "docs: a Mysten product fact, quoted. built: code or steps assembled from documented APIs. general: software knowledge with no Mysten product facts. summary: a bottom line, verdict or comparison drawn from facts the passages give, with no figure they don't state." },
          passage_id: { type: "string", description: "docs and built: the id of the passage the point rests on, such as P2. general: empty." },
          quote: { type: "string", description: "docs: a sentence or code line copied character for character from that passage. built: one if it fits, else empty. general: empty." },
          continues: { type: "boolean", description: "true when this claim continues the previous claim's paragraph" },
        },
      },
    },
  },
} as const;

export interface PromptPassage {
  ref: string;
  passage: Passage;
}

export interface Turn {
  role: "user" | "assistant";
  content: string;
}

function attr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export function numberPassages(passages: Passage[]): PromptPassage[] {
  return passages.map((passage, i) => ({ ref: `P${i + 1}`, passage }));
}

/** A supplementary passage's source as the model is told it ("sui.io blog, published 2026-10-27"); empty for the docs. */
export function sourceOf(p: Passage): string {
  const section = SITES[p.site as SiteId]?.sections.find((s) => s.name === p.section);
  if (!section?.supplementary) return "";
  const label = /\/blog\//.test(p.url) ? `${section.label ?? section.name} blog` : section.label ?? section.name;
  const published = /^Published (\S+)/m.exec(p.context ?? "")?.[1];
  return published ? `${label}, published ${published.slice(0, 10)}` : label;
}

export function buildAnswerUser(siteLabel: string, question: string, passages: PromptPassage[], history: Turn[] = [], page?: { url: string; title: string | null }): string {
  const docs = passages
    .map(({ ref, passage: p }) => {
      const source = sourceOf(p);
      return `<passage id="${ref}" page="${attr(p.title)}"${p.heading ? ` section="${attr(p.heading)}"` : ""} url="${attr(p.url)}"${source ? ` source="${attr(source)}"` : ""}>\n${p.text}\n</passage>`;
    })
    .join("\n\n");
  const earlier = history.length
    ? `<earlier_conversation>\n${history.map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`).join("\n\n")}\n</earlier_conversation>\n\n`
    : "";
  const reader = page ? `<reader_page url="${attr(page.url.slice(0, 500))}"${page.title ? ` title="${attr(page.title)}"` : ""} />\n\n` : "";
  return `Site: ${siteLabel}\n\n<passages>\n${docs}\n</passages>\n\n${earlier}${reader}<question>\n${question}\n</question>`;
}

export function parseModelAnswer(text: string): ModelAnswer | null {
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    if (typeof v !== "object" || v === null || !Array.isArray(v.claims)) return null;
    const claims = (v.claims as unknown[]).filter(
      (c): c is ModelClaim => !!c && typeof (c as ModelClaim).text === "string" && typeof (c as ModelClaim).passage_id === "string" && typeof (c as ModelClaim).quote === "string",
    );
    const kind = ANSWER_KINDS.includes(v.kind as AnswerKind) ? (v.kind as AnswerKind) : claims.length ? "answer" : "not_covered";
    return {
      language: typeof v.language === "string" && v.language ? v.language.toLowerCase() : "",
      questionType: QUESTION_TYPES.includes(v.question_type as QuestionType) ? (v.question_type as QuestionType) : "other",
      coreAsk: typeof v.core_ask === "string" ? v.core_ask.trim() : "",
      coreAnswered: typeof v.core_answered === "boolean" ? v.core_answered : kind === "answer",
      kind,
      claims,
      gaps: Array.isArray(v.missing) ? (v.missing as unknown[]).filter((x): x is string => typeof x === "string").join("; ") : typeof v.gaps === "string" ? v.gaps : "",
      related: Array.isArray(v.related_passage_ids) ? (v.related_passage_ids as unknown[]).filter((x): x is string => typeof x === "string").slice(0, 3) : [],
      message: typeof v.message === "string" ? v.message : "",
    };
  } catch {
    return null;
  }
}

/** The `language` field of a partial stream, once it has arrived. */
export function streamedLanguage(partial: string): string | undefined {
  return partial.match(/"language"\s*:\s*"([^"]*)"/)?.[1]?.toLowerCase();
}

/**
 * Claims that are complete in a partial JSON stream, in order. Lets the
 * streaming endpoint check and send each claim as soon as the model finishes
 * it, rather than after the whole reply. Tolerates anything after the last
 * complete claim.
 */
export function completeClaims(partial: string): ModelClaim[] {
  const key = partial.indexOf('"claims"');
  if (key < 0) return [];
  const open = partial.indexOf("[", key);
  if (open < 0) return [];
  const out: ModelClaim[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (let i = open + 1; i < partial.length; i++) {
    const c = partial[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") {
      if (depth === 0) start = i;
      depth += 1;
    } else if (c === "}") {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        try {
          const claim = JSON.parse(partial.slice(start, i + 1)) as ModelClaim;
          if (typeof claim.text === "string" && typeof claim.passage_id === "string" && typeof claim.quote === "string") out.push(claim);
        } catch { /* not a claim; ignore */ }
        start = -1;
      }
    } else if (c === "]" && depth === 0) break;
  }
  return out;
}

/**
 * Answer quality as a reader judges it, ours against Kapa's on the same real question (10 December
 * 2026). The replay's grader checks facts claim by claim; it does not see that an answer is a stack of
 * one-sentence paragraphs, that it never says what the reader most needs, or that it pads. This judge
 * reads both answers blind, in an order fixed by the question, as the reader sees them, and scores
 * what the reader notices:
 *
 *   direct      the first sentence or two answer what was asked
 *   complete    it covers what this asker needs to act, nothing essential left out
 *   readable    it reads as one explanation, organized, not a list of disconnected facts
 *   concise     no padding, repetition or facts the question didn't call for
 *   actionable  commands, code or a next step where the question calls for them
 *
 * each 1 to 5, and which answer the reader would rather get. Correctness stays the grader's: the
 * judge is told not to check facts, only to prefer an answer that answers over one that doesn't.
 */
import type { ModelClient, ModelUsage } from "./model";

export const DIMENSIONS = ["direct", "complete", "readable", "concise", "actionable"] as const;
export type Dimension = (typeof DIMENSIONS)[number];

const scores = { type: "object", additionalProperties: false, required: [...DIMENSIONS], properties: Object.fromEntries(DIMENSIONS.map((d) => [d, { type: "integer", description: "1 (poor) to 5 (excellent)" }])) };

export const JUDGE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["answer_a", "answer_b", "prefer", "reason", "a_weakness", "b_weakness"],
  properties: {
    answer_a: scores,
    answer_b: scores,
    prefer: { type: "string", enum: ["A", "B", "tie"] },
    reason: { type: "string", description: "One sentence: why the reader would rather get that answer." },
    a_weakness: { type: "string", description: "Answer A's biggest problem for the reader, in a few words, or 'none'." },
    b_weakness: { type: "string", description: "Answer B's biggest problem for the reader, in a few words, or 'none'." },
  },
} as const;

export const JUDGE_SYSTEM = `You judge two answers a documentation assistant could give to the same question, as the person who asked would experience them. You see the answers as that person sees them, with their citation markers and source lists.

Score each answer from 1 (poor) to 5 (excellent) on:
- direct: the first sentence or two answer what was actually asked.
- complete: it covers what this person needs to act on their question; nothing essential is missing.
- readable: it reads as one coherent explanation, organized for the question, not a pile of disconnected one-line facts.
- concise: no padding, repetition, boilerplate or facts the question didn't call for.
- actionable: it gives the commands, code or next step the question calls for (5 when none are needed and none are missing).

Then say which answer the person would rather receive, A, B, or tie, with one sentence why, and each answer's biggest weakness in a few words.

Do not check whether facts are true; another reviewer does that. Judge what the person experiences: an answer that says it cannot help, when the other answers, is worse for them. Ignore which answer is longer except where length helps or hurts the reader. The order of the answers means nothing.`;

export type Scores = Record<Dimension, number>;
export interface Judgement { ours: Scores; kapa: Scores; prefer: "ours" | "kapa" | "tie"; reason: string; ours_weakness: string; kapa_weakness: string; ours_was: "A" | "B" }

/** Ours is A for about half the questions, the same half every run. */
export function oursFirst(question: string): boolean {
  let h = 2166136261;
  for (const ch of question) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0) % 2 === 0;
}

/** Our answer as the widget shows it: the text with its markers, then the numbered sources. */
export function asShown(answer: string, citations: Array<{ title?: string; url: string }> = []): string {
  // Numbered as the markers number them: one entry per citation, as the widget's source list shows them.
  const sources = citations.map((c, i) => `${i + 1}. ${c.title ?? c.url} (${c.url})`);
  return sources.length ? `${answer}\n\nSources:\n${sources.join("\n")}` : answer;
}

function readScores(v: unknown): Scores {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  return Object.fromEntries(DIMENSIONS.map((d) => [d, Math.min(5, Math.max(1, Number(o[d]) || 1))])) as Scores;
}

/** The earlier conversation, as the judge reads it: each turn cut to keep the prompt bounded. */
export function earlierConversation(history: Array<{ role: string; content: string }> = []): string {
  if (!history.length) return "";
  const turns = history.map((t) => `${t.role === "user" ? "Person" : "Assistant"}: ${t.content.length > 1500 ? `${t.content.slice(0, 1500)}…` : t.content}`);
  return `<earlier_conversation>\nBoth answers were given with this conversation before the question. Judge them as the next reply in it.\n\n${turns.join("\n\n")}\n</earlier_conversation>\n\n`;
}

export async function judgePair(model: ModelClient, siteLabel: string, question: string, ours: string, kapa: string, history: Array<{ role: string; content: string }> = []): Promise<{ judgement: Judgement; usage: ModelUsage }> {
  const first = oursFirst(question);
  const [a, b] = first ? [ours, kapa] : [kapa, ours];
  const res = await model.generate({
    purpose: "judge",
    system: JUDGE_SYSTEM,
    user: `Documentation: ${siteLabel}\n\n${earlierConversation(history)}<question>\n${question}\n</question>\n\n<answer_a>\n${a}\n</answer_a>\n\n<answer_b>\n${b}\n</answer_b>`,
    schema: JUDGE_SCHEMA as unknown as Record<string, unknown>,
    maxTokens: 4000,
  });
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(res.text); } catch { /* scored as 1s, below */ }
  const sa = readScores(raw.answer_a), sb = readScores(raw.answer_b);
  const p = raw.prefer === "A" || raw.prefer === "B" ? raw.prefer : "tie";
  return {
    judgement: {
      ours: first ? sa : sb,
      kapa: first ? sb : sa,
      prefer: p === "tie" ? "tie" : (p === "A") === first ? "ours" : "kapa",
      reason: String(raw.reason ?? ""),
      ours_weakness: String((first ? raw.a_weakness : raw.b_weakness) ?? ""),
      kapa_weakness: String((first ? raw.b_weakness : raw.a_weakness) ?? ""),
      ours_was: first ? "A" : "B",
    },
    usage: res.usage,
  };
}

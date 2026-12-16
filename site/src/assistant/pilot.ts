/**
 * The side-by-side pilot, in numbers: our widget's questions on a site
 * against Kapa's on the same site over the same days. During the pilot a
 * reader gets one assistant or the other (the site routes its "Ask AI"
 * buttons by cohort), so the two sides answer different readers' questions
 * and are compared on behaviour, not on the same answers. Quality on the same
 * questions comes from the replay, run over the pilot weeks' Kapa questions.
 *
 * Reads only local files: the question log and the dashboard's saved Kapa
 * exports. No model calls.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { QuestionRecord } from "./log";
import { SITES, type SiteId } from "./sites";

export interface PilotRow {
  time: string;
  user: string | null;
  thread: string;
  question: string;
  uncertain: boolean;
  page: string;
}

/**
 * Kapa's widget questions for a site, every saved export, one row per question
 * asked (a weekly export overlaps the next, so rows are keyed by time and
 * text). MCP questions are left out: the pilot replaces the widget.
 */
export function loadKapaRows(reportsDir: string, site: SiteId): PilotRow[] {
  if (!existsSync(reportsDir)) return [];
  const rows = new Map<string, PilotRow>();
  for (const run of readdirSync(reportsDir).sort()) {
    const file = join(reportsDir, run, "data", `${SITES[site].kapaFile}_kapa_raw.json`);
    if (!existsSync(file)) continue;
    let data: { question_answers?: unknown };
    try { data = JSON.parse(readFileSync(file, "utf8")); } catch { continue; }
    for (const raw of Array.isArray(data.question_answers) ? data.question_answers : []) {
      const q = raw as Record<string, unknown>;
      const question = typeof q.question === "string" ? q.question.trim() : "";
      const time = typeof q.timestamp === "string" ? q.timestamp : "";
      if (!question || !time) continue;
      if (q.integration_type !== SITES[site].kapaIntegration) continue;
      rows.set(`${time}\u0000${question}`, {
        time,
        user: typeof q.user_id === "string" && q.user_id ? q.user_id : null,
        thread: typeof q.thread_id === "string" && q.thread_id ? q.thread_id : `${time}`,
        question,
        uncertain: !!q.is_uncertain,
        page: typeof q.origin_url === "string" ? q.origin_url : "",
      });
    }
  }
  return [...rows.values()];
}

export interface SideStats {
  questions: number;
  users: number | null;
  threads: number;
  /** Threads with a follow-up question. */
  followUps: number;
  uncertain: number;
  /** Readers who asked on two or more days. */
  returning: number | null;
  topPages: { page: string; n: number }[];
}

export function sideStats(rows: PilotRow[]): SideStats {
  const users = new Set(rows.map((r) => r.user).filter((u): u is string => !!u));
  const threads = new Map<string, number>();
  for (const r of rows) threads.set(r.thread, (threads.get(r.thread) ?? 0) + 1);
  const days = new Map<string, Set<string>>();
  for (const r of rows) if (r.user) (days.get(r.user) ?? days.set(r.user, new Set()).get(r.user)!).add(r.time.slice(0, 10));
  const pages = new Map<string, number>();
  for (const r of rows) {
    const p = normalizePage(r.page);
    if (p) pages.set(p, (pages.get(p) ?? 0) + 1);
  }
  return {
    questions: rows.length,
    users: users.size ? users.size : null,
    threads: threads.size,
    followUps: [...threads.values()].filter((n) => n > 1).length,
    uncertain: rows.filter((r) => r.uncertain).length,
    returning: users.size ? [...days.values()].filter((d) => d.size > 1).length : null,
    topPages: [...pages].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([page, n]) => ({ page, n })),
  };
}

/** The path of a page URL without query, fragment or trailing slash ("/" for the home page). */
export function normalizePage(url: string): string {
  try {
    const u = new URL(url);
    return u.pathname.replace(/\/+$/, "") || "/";
  } catch {
    return "";
  }
}

export interface OursExtra {
  feedbackUp: number;
  feedbackDown: number;
  comments: string[];
  medianLatencyMs: number | null;
  p90LatencyMs: number | null;
  kinds: Record<string, number>;
  tokens: number;
}

export function oursExtra(records: QuestionRecord[]): OursExtra {
  const lat = records.map((r) => r.latency_ms).filter((n) => Number.isFinite(n)).sort((a, b) => a - b);
  const at = (q: number) => (lat.length ? lat[Math.min(lat.length - 1, Math.floor(q * lat.length))] : null);
  const kinds: Record<string, number> = {};
  for (const r of records) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
  return {
    feedbackUp: records.filter((r) => r.feedback?.rating === "up").length,
    feedbackDown: records.filter((r) => r.feedback?.rating === "down").length,
    comments: records.map((r) => r.feedback?.comment).filter((c): c is string => !!c),
    medianLatencyMs: at(0.5),
    p90LatencyMs: at(0.9),
    kinds,
    tokens: records.reduce((n, r) => n + r.input_tokens + r.output_tokens + r.cache_read_input_tokens + r.cache_creation_input_tokens + (r.query_prep ? r.query_prep.input_tokens + r.query_prep.output_tokens : 0), 0),
  };
}

/** Our widget's questions for a site in [from, to], optionally one cohort ("cohort:<name>" tag). */
export function oursInWindow(records: QuestionRecord[], site: SiteId, from: string, to: string, cohort?: string): QuestionRecord[] {
  return records.filter((r) => r.site === site && r.channel === "chat" && inWindow(r.time, from, to) && (!cohort || r.custom_tags.includes(`cohort:${cohort}`)));
}

/** True for an ISO time on a day from `from` to `to` inclusive (YYYY-MM-DD, UTC). */
export function inWindow(time: string, from: string, to: string): boolean {
  const d = time.slice(0, 10);
  return d >= from && d <= to;
}

export function recordRow(r: QuestionRecord): PilotRow {
  return { time: r.time, user: r.user_id, thread: r.thread_id, question: r.question, uncertain: r.uncertain, page: r.page };
}

const pct = (n: number, d: number) => (d ? `${((100 * n) / d).toFixed(0)}%` : "–");

export function pilotMarkdown(site: SiteId, from: string, to: string, ours: SideStats, extra: OursExtra, kapa: SideStats, cohort?: string): string {
  const per = (s: SideStats) => (s.users ? (s.questions / s.users).toFixed(1) : "–");
  const lines = [
    `# Pilot: ${SITES[site].label}, ${from} to ${to}`,
    "",
    `Ours: the widget's questions${cohort ? ` from cohort \`${cohort}\`` : ""}. Kapa: its widget's questions on ${SITES[site].kapaIntegration} over the same days, from the dashboard's saved exports. The two sides are different readers, so compare rates, not counts.`,
    "",
    "| | Ours | Kapa |",
    "|---|---|---|",
    `| Questions | ${ours.questions} | ${kapa.questions} |`,
    `| Readers asking | ${ours.users ?? "–"} | ${kapa.users ?? "–"} |`,
    `| Questions per reader | ${per(ours)} | ${per(kapa)} |`,
    `| Conversations with a follow-up | ${pct(ours.followUps, ours.threads)} | ${pct(kapa.followUps, kapa.threads)} |`,
    `| Marked uncertain | ${pct(ours.uncertain, ours.questions)} | ${pct(kapa.uncertain, kapa.questions)} |`,
    `| Readers who came back another day | ${ours.users ? pct(ours.returning ?? 0, ours.users) : "–"} | ${kapa.users ? pct(kapa.returning ?? 0, kapa.users) : "–"} |`,
    "",
    "## Ours only",
    "",
    `- Feedback: ${extra.feedbackUp} up, ${extra.feedbackDown} down${extra.feedbackUp + extra.feedbackDown ? ` (${pct(extra.feedbackUp, extra.feedbackUp + extra.feedbackDown)} up)` : ""}. Kapa's export has no feedback to compare.`,
    `- Latency: median ${extra.medianLatencyMs === null ? "–" : `${(extra.medianLatencyMs / 1000).toFixed(1)} s`}, 90th percentile ${extra.p90LatencyMs === null ? "–" : `${(extra.p90LatencyMs / 1000).toFixed(1)} s`}.`,
    `- Answer kinds: ${Object.entries(extra.kinds).sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(", ") || "–"}.`,
    `- Tokens: ${extra.tokens.toLocaleString("en-US")} (answers and query preparation, cache reads included).`,
    ...(extra.comments.length ? ["", "Comments:", "", ...extra.comments.slice(0, 20).map((c) => `- ${c.replace(/\s+/g, " ").slice(0, 300)}`)] : []),
    "",
    "## Pages asked from",
    "",
    "| Ours | Kapa |",
    "|---|---|",
    ...Array.from({ length: Math.max(ours.topPages.length, kapa.topPages.length) }, (_, i) => {
      const o = ours.topPages[i], k = kapa.topPages[i];
      return `| ${o ? `${o.page} (${o.n})` : ""} | ${k ? `${k.page} (${k.n})` : ""} |`;
    }),
    "",
    `Quality on the same questions: \`npm run replay -- --sites ${site} --since ${from}\` answers the pilot weeks' Kapa questions with ours and grades both (paid; it prints its estimate first).`,
    "",
  ];
  return lines.join("\n");
}

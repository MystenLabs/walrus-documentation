/**
 * Checkpoints for replay runs, so a run that dies part way (a 2-hour limit
 * ended a 104-question run at question 85 on 9 December 2026, with nothing
 * saved) can be resumed instead of paid for twice.
 *
 * At the start of a run the output directory gets `run.json` (the settings the
 * run was started with) and an empty `checkpoint.jsonl`. Each finished item
 * (answer, grade and that item's usage) is appended to `checkpoint.jsonl` as
 * one line the moment it is done. `--resume <dir>` reloads the checkpoint,
 * refuses if the run's settings differ from `run.json`, skips the finished
 * items (matched by site, question text, mode and seed) and runs the rest; the
 * report is written over all of them, with usage totals that include the
 * checkpointed items.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelUsage } from "./model";

/** sample: a seeded sample of perSite a site; all: every answered question; written: a written set; regrade: grading a saved report again. */
export type RunMode = "sample" | "all" | "written" | "regrade";

/** What has to match for a resumed run to be the same run. */
export interface RunSettings {
  mode: RunMode;
  seed: number;
  dryRun: boolean;
  /** Questions a site in sample mode; null otherwise. */
  perSite: number | null;
  sites: string[];
  /** Written sets (written mode). */
  written?: string[];
  /** The report being regraded (regrade mode). */
  regradeOf?: string;
  /** Only Kapa questions asked on or after this day (YYYY-MM-DD): the pilot weeks, unseen while tuning. */
  since?: string;
  model: string;
  graderModel: string;
  /** Null when query translation and rewriting are off. */
  translateModel: string | null;
  effort: string;
  topK: number;
}

/** One item's share of the report's usage totals. */
export interface ItemUsage {
  usage: ModelUsage;
  queryPrep: { translations: number; rewrites: number; usage: ModelUsage };
  embeddingTokens: number;
}

export interface CheckpointRecord<T> {
  mode: RunMode;
  seed: number;
  site: string;
  question: string;
  item: T;
  usage: ItemUsage;
  finishedAt: string;
}

interface RunFile {
  settings: RunSettings;
  /** The command-line arguments the run was started with, for the resume hint. */
  argv: string[];
  startedAt: string;
  resumedAt: string[];
}

export const RUN_FILE = "run.json";
export const CHECKPOINT_FILE = "checkpoint.jsonl";

function settingsDiff(a: RunSettings, b: RunSettings): string[] {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])] as Array<keyof RunSettings>;
  return keys.filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null))
    .map((k) => `${k}: was ${JSON.stringify(a[k] ?? null)}, now ${JSON.stringify(b[k] ?? null)}`);
}

export class Checkpoint<T> {
  private readonly done = new Map<string, CheckpointRecord<T>[]>();

  private constructor(
    readonly dir: string,
    readonly settings: RunSettings,
    readonly startedAt: string,
    readonly resumedAt: string[],
    records: CheckpointRecord<T>[],
  ) {
    for (const r of records) {
      const k = this.key(r.site, r.question, r.mode, r.seed);
      this.done.set(k, [...(this.done.get(k) ?? []), r]);
    }
    this.loaded = records.length;
  }

  /** Items reloaded from the checkpoint when the run was resumed. */
  readonly loaded: number;

  get path(): string {
    return join(this.dir, CHECKPOINT_FILE);
  }

  private key(site: string, question: string, mode = this.settings.mode, seed = this.settings.seed): string {
    return JSON.stringify([mode, seed, site, question]);
  }

  /**
   * Start a new run in `dir`: create it, write run.json and an empty
   * checkpoint. Refuses a directory that already holds a checkpoint with
   * items in it (resume that instead, or pick another --out).
   */
  static start<T>(dir: string, settings: RunSettings, argv: string[]): Checkpoint<T> {
    mkdirSync(dir, { recursive: true });
    const path = join(dir, CHECKPOINT_FILE);
    if (existsSync(path) && readFileSync(path, "utf8").trim()) {
      throw new Error(`${dir} already has a checkpoint with finished items; resume it with --resume ${dir}, or choose another --out`);
    }
    const startedAt = new Date().toISOString();
    const run: RunFile = { settings, argv, startedAt, resumedAt: [] };
    writeFileSync(join(dir, RUN_FILE), JSON.stringify(run, null, 2));
    writeFileSync(path, "");
    return new Checkpoint<T>(dir, settings, startedAt, [], []);
  }

  /**
   * Reload a run to resume it (read only; see markResumed). Throws when `dir` has no run.json, or when the
   * settings given now differ from the ones the run was started with, naming
   * each difference and the original arguments. A last line cut off mid-write
   * is ignored (that item is simply run again).
   */
  static resume<T>(dir: string, settings: RunSettings): Checkpoint<T> {
    const runPath = join(dir, RUN_FILE);
    if (!existsSync(runPath)) throw new Error(`cannot resume ${dir}: no ${RUN_FILE} there`);
    const run = JSON.parse(readFileSync(runPath, "utf8")) as RunFile;
    const diff = settingsDiff(run.settings, settings);
    if (diff.length) {
      throw new Error(`cannot resume ${dir}: the run's settings differ from the ones it was started with (${diff.join("; ")}). ` +
        `It was started with: ${run.argv.join(" ")}`);
    }
    const path = join(dir, CHECKPOINT_FILE);
    const records: CheckpointRecord<T>[] = [];
    if (existsSync(path)) {
      for (const line of readFileSync(path, "utf8").split("\n")) {
        if (!line.trim()) continue;
        try { records.push(JSON.parse(line) as CheckpointRecord<T>); } catch { /* a line cut off by the kill */ }
      }
    }
    return new Checkpoint<T>(dir, settings, run.startedAt, [...(run.resumedAt ?? [])], records);
  }

  /** Record in run.json that the run was resumed now. Called once the resumed run actually starts. */
  markResumed(): void {
    const runPath = join(this.dir, RUN_FILE);
    const run = JSON.parse(readFileSync(runPath, "utf8")) as RunFile;
    this.resumedAt.push(new Date().toISOString());
    writeFileSync(runPath, JSON.stringify({ ...run, resumedAt: this.resumedAt }, null, 2));
  }

  /** The original arguments of the run in `dir`, if it has run.json. */
  static argvOf(dir: string): string[] | undefined {
    const runPath = join(dir, RUN_FILE);
    return existsSync(runPath) ? (JSON.parse(readFileSync(runPath, "utf8")) as RunFile).argv : undefined;
  }

  /** Take the finished record for this question, if any (each record is used once). */
  take(site: string, question: string): CheckpointRecord<T> | undefined {
    const list = this.done.get(this.key(site, question));
    return list?.shift();
  }

  /** The items of `items` the checkpoint does not cover, in order, without using any record up. */
  pending<Q>(items: Q[], site: (q: Q) => string, question: (q: Q) => string): Q[] {
    const left = new Map([...this.done].map(([k, v]) => [k, v.length]));
    return items.filter((q) => {
      const k = this.key(site(q), question(q));
      const n = left.get(k) ?? 0;
      if (n > 0) { left.set(k, n - 1); return false; }
      return true;
    });
  }

  /** Append one finished item. Synchronous, so it is on disk before the next call starts. */
  append(site: string, question: string, item: T, usage: ItemUsage): void {
    const rec: CheckpointRecord<T> = { mode: this.settings.mode, seed: this.settings.seed, site, question, item, usage, finishedAt: new Date().toISOString() };
    appendFileSync(this.path, JSON.stringify(rec) + "\n");
  }
}

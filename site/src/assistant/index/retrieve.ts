/**
 * Retrieval over a site index.
 *
 * BM25 over heading-scoped passages, with the page title and heading counted
 * as part of the passage (a question that names a page's topic should find the
 * page even when the body uses a pronoun), and an exact-phrase bonus as in
 * tools/pi-evals/src/local-docs.ts.
 *
 * Embeddings come later. Anything that implements `Retriever` can replace or be
 * combined with this one (see `HybridRetriever`), so adding a vector index
 * means writing one class, not touching answer.ts.
 */
import type { Passage } from "./chunk";
import { tokenize } from "./tokenize";

export interface Hit {
  passage: Passage;
  score: number;
}

export interface Retriever {
  search(query: string, k: number): Hit[] | Promise<Hit[]>;
}

const K1 = 1.2;
const B = 0.75;
/** Title and heading words count this many times. */
const HEADING_WEIGHT = 2;
/** Words from a passage's search context (heading path, commands, frontmatter) count this many times. */
const CONTEXT_WEIGHT = 1;

/**
 * Words developers use for what the docs call something else. A query word
 * also searches for its synonyms, at half weight, so "download with walrus
 * cli" reaches the page about `walrus read`. Kept short and specific: each
 * entry here was a real miss in a replay.
 */
const SYNONYMS: Record<string, string[]> = {
  upload: ["store", "publish"],
  download: ["read", "fetch"],
  folder: ["directory"],
  directory: ["folder", "path"],
  remove: ["delete"],
  frozen: ["freeze"],
  freezable: ["freeze"],
  // Hashi's pages say Bitcoin where questions say BTC.
  btc: ["bitcoin"],
  // 10 December Walrus misses. Server questions ("system requirements",
  // "which OS") are answered by a setup page's Prerequisites ("Linux operating
  // system (Ubuntu 24.04 recommended)").
  requirement: ["prerequisite"],
  prerequisite: ["requirement"],
  os: ["operating system"],
  // Upload speed questions: the pages talk about throughput and bandwidth.
  speed: ["throughput", "bandwidth"],
  fast: ["throughput", "speed"],
  faster: ["throughput", "speed"],
  performance: ["throughput"],
  aggressive: ["throughput", "concurrent"],
  // Operator income: the pages say rewards, commission and the storage fund.
  earn: ["reward"],
  earning: ["reward"],
  revenue: ["reward", "commission"],
  income: ["reward", "commission"],
  profit: ["reward", "commission"],
};

export class Bm25Retriever implements Retriever {
  private readonly tf: Map<string, number>[];
  private readonly len: number[];
  private readonly avgLen: number;
  private readonly idf = new Map<string, number>();

  constructor(public readonly passages: Passage[]) {
    this.tf = passages.map((p) => {
      const c = new Map<string, number>();
      for (const w of tokenize(p.text)) c.set(w, (c.get(w) ?? 0) + 1);
      for (const w of tokenize(`${p.title} ${p.heading}`)) c.set(w, (c.get(w) ?? 0) + HEADING_WEIGHT);
      if (p.context) for (const w of tokenize(p.context)) c.set(w, (c.get(w) ?? 0) + CONTEXT_WEIGHT);
      for (const cmd of p.commands ?? []) for (const w of tokenize(cmd)) c.set(w, (c.get(w) ?? 0) + HEADING_WEIGHT);
      return c;
    });
    this.len = this.tf.map((c) => [...c.values()].reduce((a, b) => a + b, 0));
    this.avgLen = this.len.reduce((a, b) => a + b, 0) / Math.max(1, this.len.length);
    const df = new Map<string, number>();
    for (const c of this.tf) for (const w of c.keys()) df.set(w, (df.get(w) ?? 0) + 1);
    const n = passages.length;
    for (const [w, d] of df) this.idf.set(w, Math.log(1 + (n - d + 0.5) / (d + 0.5)));
  }

  get size(): number {
    return this.passages.length;
  }

  /** Best first; empty when no passage shares a term with the query. */
  search(query: string, k: number): Hit[] {
    return this.score(query, k);
  }

  /**
   * The same scoring (and the whole index's term weights) over the passages
   * `keep` accepts: one page's sections, or a part of another site.
   */
  searchWithin(query: string, k: number, keep: (p: Passage) => boolean): Hit[] {
    return this.score(query, k, keep);
  }

  private score(query: string, k: number, keep?: (p: Passage) => boolean): Hit[] {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !this.passages.length) return [];
    // Synonyms search at half weight and do not count toward coverage.
    const weights = new Map<string, number>(terms.map((t) => [t, 1]));
    for (const t of terms) for (const syn of SYNONYMS[t] ?? []) for (const w of tokenize(syn)) if (!weights.has(w)) weights.set(w, 0.5);
    const phrase = query.trim().toLowerCase().replace(/[?.!]+$/, "");
    const scored: Hit[] = [];
    this.tf.forEach((counts, i) => {
      if (keep && !keep(this.passages[i])) return;
      let score = 0;
      let matched = 0;
      for (const [t, wt] of weights) {
        const f = counts.get(t);
        if (!f) continue;
        if (wt === 1) matched += 1;
        const norm = K1 * (1 - B + (B * this.len[i]) / this.avgLen);
        score += wt * (this.idf.get(t) ?? 0) * ((f * (K1 + 1)) / (f + norm));
      }
      if (!matched) return;
      // Covering more of the question's distinct terms beats repeating one of them.
      score *= 0.5 + (0.5 * matched) / terms.length;
      if (phrase.length > 12 && this.passages[i].text.toLowerCase().includes(phrase)) score *= 2;
      scored.push({ passage: this.passages[i], score });
    });
    scored.sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id));
    return diversify(scored, k);
  }
}

/**
 * At most two passages per page in the top k, so one long page cannot crowd out
 * the page that actually answers the question.
 */
export function diversify(hits: Hit[], k: number, perPage = 2): Hit[] {
  const out: Hit[] = [];
  const perUrl = new Map<string, number>();
  for (const h of hits) {
    const page = h.passage.url.split("#")[0];
    const n = perUrl.get(page) ?? 0;
    if (n >= perPage) continue;
    perUrl.set(page, n + 1);
    out.push(h);
    if (out.length >= k) break;
  }
  return out;
}

/**
 * Reciprocal-rank fusion: each list adds 1 / (rrfK + rank) to a passage's
 * score, so a passage near the top of several lists beats one at the top of
 * one. Rank-based, so lists scored on different scales (BM25, cosine) mix.
 */
export function rrf(lists: Hit[][], k: number, rrfK = 60): Hit[] {
  const fused = new Map<string, Hit>();
  for (const list of lists) {
    list.forEach((h, rank) => {
      const prev = fused.get(h.passage.id);
      fused.set(h.passage.id, { passage: h.passage, score: (prev?.score ?? 0) + 1 / (rrfK + rank + 1) });
    });
  }
  return diversify([...fused.values()].sort((a, b) => b.score - a.score || a.passage.id.localeCompare(b.passage.id)), k);
}

/** Several retrievers fused by reciprocal rank (BM25 plus vectors, when embeddings are built). */
export class HybridRetriever implements Retriever {
  constructor(private readonly parts: Retriever[], private readonly rrfK = 60) {}

  async search(query: string, k: number): Promise<Hit[]> {
    const lists = await Promise.all(this.parts.map((r) => r.search(query, k * 3)));
    return rrf(lists, k, this.rrfK);
  }
}

/**
 * Vector retrieval: cosine similarity between the question's embedding and
 * each passage's. Combined with BM25 by `HybridRetriever` (reciprocal rank
 * fusion), which keeps exact-name matches (a function, a flag) that
 * embeddings blur, and adds the paraphrase and cross-language matches that
 * keywords miss.
 */
import type { Embedder } from "../embed/embedder";
import { contentHash, type EmbeddingSet } from "../embed/store";
import type { Passage } from "./chunk";
import { diversify, type Hit, type Retriever } from "./retrieve";

export class VectorRetriever implements Retriever {
  private readonly rows: Array<{ passage: Passage; v: Float32Array }>;
  /** Query vectors by text. The replay asks the same question of several components. */
  private readonly cache = new Map<string, Float32Array>();
  /** Query tokens spent, for the replay's usage report. */
  queryTokens = 0;

  constructor(passages: Passage[], set: EmbeddingSet, private readonly embedder: Embedder) {
    this.rows = passages.flatMap((p) => {
      const v = set.vectors.get(contentHash(p));
      return v ? [{ passage: p, v }] : [];
    });
  }

  get size(): number {
    return this.rows.length;
  }

  async search(query: string, k: number): Promise<Hit[]> {
    let q = this.cache.get(query);
    if (!q) {
      const r = await this.embedder.embedQuery(query);
      q = r.vectors[0];
      this.queryTokens += r.tokens;
      if (this.cache.size > 1000) this.cache.clear();
      this.cache.set(query, q);
    }
    const scored = this.rows.map(({ passage, v }) => {
      let dot = 0;
      for (let i = 0; i < v.length; i++) dot += v[i] * q![i];
      return { passage, score: dot };
    });
    scored.sort((a, b) => b.score - a.score);
    return diversify(scored.slice(0, k * 4), k);
  }
}

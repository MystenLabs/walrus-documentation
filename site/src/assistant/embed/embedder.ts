/**
 * Embedding providers, behind one interface so the index does not care which.
 *
 * Voyage AI first (multilingual, hosted). The stub is for tests and dry runs:
 * free, deterministic, offline. A local open model (for example a
 * multilingual e5 or bge model served by a sidecar) is a third
 * implementation of `Embedder`; nothing else changes.
 *
 * Every vector is L2-normalised here, so retrieval can use a dot product as
 * cosine similarity whatever the provider returns.
 */
import { createHash } from "node:crypto";
import { tokenize } from "../index/tokenize";

export interface EmbedResult {
  vectors: Float32Array[];
  /** Tokens the provider billed, or our estimate when it reports none. */
  tokens: number;
}

export interface Embedder {
  /** Provider and model, e.g. "voyage:voyage-4". Embeddings are stored per id, so changing it re-embeds. */
  readonly id: string;
  readonly dims: number;
  /** True when calls cost money; used to refuse paid work without --yes. */
  readonly paid: boolean;
  embedDocuments(texts: string[]): Promise<EmbedResult>;
  embedQuery(text: string): Promise<EmbedResult>;
}

export function normalize(v: ArrayLike<number>): Float32Array {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  const n = Math.sqrt(sum) || 1;
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = v[i] / n;
  return out;
}

/**
 * Rough token count for estimates. 2.6 characters a token is what Claude's
 * tokenizer measured on these docs (see ESTIMATE in replay.ts); Voyage's
 * tokenizer differs, so for embeddings treat the result as an estimate on
 * the high side rather than a quote.
 */
export function estimateTokens(text: string, charsPerToken = 2.6): number {
  return Math.ceil(text.length / charsPerToken);
}

export interface VoyageOptions {
  apiKey: string;
  /** voyage-4 is Voyage's general-purpose multilingual model as of December 2026; voyage-4-large is the higher-quality one. */
  model?: string;
  dims?: number;
  /** Inputs per request. The API allows 1,000 and 320K tokens for voyage-4; passages are under 600 tokens. */
  batchSize?: number;
  fetchImpl?: typeof fetch;
}

/** Voyage AI embeddings over its HTTP API (POST /v1/embeddings). */
export class VoyageEmbedder implements Embedder {
  readonly id: string;
  readonly dims: number;
  readonly paid = true;
  private readonly model: string;
  private readonly batchSize: number;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: VoyageOptions) {
    this.model = opts.model ?? "voyage-4";
    this.dims = opts.dims ?? 1024;
    this.batchSize = opts.batchSize ?? 128;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.id = `voyage:${this.model}:${this.dims}`;
  }

  private async call(input: string[], inputType: "document" | "query"): Promise<EmbedResult> {
    const body = JSON.stringify({ input, model: this.model, input_type: inputType, output_dimension: this.dims, truncation: true });
    for (let attempt = 0; ; attempt++) {
      const res = await this.fetchImpl("https://api.voyageai.com/v1/embeddings", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.opts.apiKey}` },
        body,
      });
      if (res.ok) {
        const json = (await res.json()) as { data: Array<{ embedding: number[]; index: number }>; usage?: { total_tokens?: number } };
        const vectors: Float32Array[] = new Array(input.length);
        for (const d of json.data) vectors[d.index] = normalize(d.embedding);
        return { vectors, tokens: json.usage?.total_tokens ?? input.reduce((a, t) => a + estimateTokens(t), 0) };
      }
      // Rate limits and server errors are worth a few retries; a 4xx otherwise means the request is wrong.
      if ((res.status === 429 || res.status >= 500) && attempt < 4) {
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
        continue;
      }
      throw new Error(`Voyage embeddings failed: ${res.status} ${(await res.text()).slice(0, 300)}`);
    }
  }

  async embedDocuments(texts: string[]): Promise<EmbedResult> {
    const vectors: Float32Array[] = [];
    let tokens = 0;
    for (let i = 0; i < texts.length; i += this.batchSize) {
      const r = await this.call(texts.slice(i, i + this.batchSize), "document");
      vectors.push(...r.vectors);
      tokens += r.tokens;
    }
    return { vectors, tokens };
  }

  embedQuery(text: string): Promise<EmbedResult> {
    return this.call([text], "query");
  }
}

/**
 * Feature hashing of words and character trigrams into a fixed vector. Not a
 * semantic model: it only lets tests and dry runs exercise the vector path,
 * and the trigrams give it a little cross-form matching ("sponsor" and
 * "sponsored"). Real multilingual matching needs a real model.
 */
export class StubEmbedder implements Embedder {
  readonly id: string;
  readonly paid = false;
  readonly calls: string[][] = [];

  constructor(readonly dims = 256) {
    this.id = `stub:hash:${dims}`;
  }

  private vec(text: string): Float32Array {
    const v = new Float32Array(this.dims);
    const add = (feature: string, w: number) => {
      const h = createHash("md5").update(feature).digest();
      const i = h.readUInt32LE(0) % this.dims;
      v[i] += (h[4] & 1 ? 1 : -1) * w;
    };
    for (const w of tokenize(text)) {
      add(`w:${w}`, 1);
      for (let i = 0; i + 3 <= w.length; i++) add(`t:${w.slice(i, i + 3)}`, 0.3);
    }
    return normalize(v);
  }

  async embedDocuments(texts: string[]): Promise<EmbedResult> {
    this.calls.push(texts);
    return { vectors: texts.map((t) => this.vec(t)), tokens: texts.reduce((a, t) => a + estimateTokens(t), 0) };
  }

  async embedQuery(text: string): Promise<EmbedResult> {
    this.calls.push([text]);
    return { vectors: [this.vec(text)], tokens: estimateTokens(text) };
  }
}

/**
 * The embedder the environment asks for. ASSISTANT_EMBEDDER is "voyage"
 * (default when VOYAGE_API_KEY is set), "stub", or "none". Returns null for
 * BM25 only, with the reason, so callers can say why in their logs.
 */
export function embedderFromEnv(env = process.env): { embedder: Embedder | null; reason: string } {
  const choice = env.ASSISTANT_EMBEDDER || (env.VOYAGE_API_KEY ? "voyage" : "none");
  if (choice === "stub") return { embedder: new StubEmbedder(), reason: "stub embedder (ASSISTANT_EMBEDDER=stub)" };
  if (choice === "none") return { embedder: null, reason: env.VOYAGE_API_KEY ? "ASSISTANT_EMBEDDER=none" : "VOYAGE_API_KEY is not set" };
  if (choice !== "voyage") throw new Error(`ASSISTANT_EMBEDDER must be voyage, stub or none, got ${choice}`);
  if (!env.VOYAGE_API_KEY) return { embedder: null, reason: "ASSISTANT_EMBEDDER=voyage but VOYAGE_API_KEY is not set" };
  return {
    embedder: new VoyageEmbedder({ apiKey: env.VOYAGE_API_KEY, model: env.ASSISTANT_EMBED_MODEL || "voyage-4", dims: env.ASSISTANT_EMBED_DIMS ? Number(env.ASSISTANT_EMBED_DIMS) : 1024 }),
    reason: `Voyage ${env.ASSISTANT_EMBED_MODEL || "voyage-4"}`,
  };
}

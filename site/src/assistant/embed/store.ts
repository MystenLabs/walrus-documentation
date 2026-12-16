/**
 * Passage embeddings on disk, beside the index: .data/emb/<site>.<embedder>.bin
 * (float32 rows) and .json (which content hash each row belongs to).
 *
 * Rows are keyed by a hash of the text that was embedded, not by passage id,
 * so a rebuild re-embeds only passages whose title, heading or text changed.
 * Rows for passages that no longer exist are dropped on save.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Passage } from "../index/chunk";
import type { SiteId } from "../sites";
import { estimateTokens, type Embedder } from "./embedder";

/** What gets embedded for a passage: where it sits on the site, then its text. */
export function embedText(p: Passage): string {
  return `${p.title}${p.heading ? ` > ${p.heading}` : ""}\n\n${p.text}`;
}

export function contentHash(p: Passage): string {
  return createHash("sha1").update(embedText(p)).digest("hex").slice(0, 16);
}

function paths(dataDir: string, site: SiteId, embedderId: string) {
  const safe = embedderId.replace(/[^a-z0-9.-]+/gi, "_");
  const base = join(dataDir, "emb", `${site}.${safe}`);
  return { json: `${base}.json`, bin: `${base}.bin` };
}

export interface EmbeddingSet {
  embedder: string;
  dims: number;
  /** content hash -> vector */
  vectors: Map<string, Float32Array>;
}

export function loadEmbeddings(dataDir: string, site: SiteId, embedderId: string): EmbeddingSet | null {
  const p = paths(dataDir, site, embedderId);
  if (!existsSync(p.json) || !existsSync(p.bin)) return null;
  const meta = JSON.parse(readFileSync(p.json, "utf8")) as { embedder: string; dims: number; hashes: string[] };
  const buf = readFileSync(p.bin);
  const all = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
  if (all.length !== meta.hashes.length * meta.dims) throw new Error(`${p.bin} does not match ${p.json}; rebuild embeddings`);
  const vectors = new Map<string, Float32Array>();
  meta.hashes.forEach((h, i) => vectors.set(h, all.slice(i * meta.dims, (i + 1) * meta.dims)));
  return { embedder: meta.embedder, dims: meta.dims, vectors };
}

export function saveEmbeddings(dataDir: string, site: SiteId, set: EmbeddingSet): void {
  const p = paths(dataDir, site, set.embedder);
  mkdirSync(join(dataDir, "emb"), { recursive: true });
  const hashes = [...set.vectors.keys()];
  const all = new Float32Array(hashes.length * set.dims);
  hashes.forEach((h, i) => all.set(set.vectors.get(h)!, i * set.dims));
  writeFileSync(`${p.bin}.tmp`, Buffer.from(all.buffer));
  writeFileSync(`${p.json}.tmp`, JSON.stringify({ embedder: set.embedder, dims: set.dims, hashes }));
  renameSync(`${p.bin}.tmp`, p.bin);
  renameSync(`${p.json}.tmp`, p.json);
}

/** Passages whose current text has no stored vector. */
export function missingPassages(passages: Passage[], existing: EmbeddingSet | null): Passage[] {
  const seen = new Set<string>();
  return passages.filter((p) => {
    const h = contentHash(p);
    if (existing?.vectors.has(h) || seen.has(h)) return false;
    seen.add(h);
    return true;
  });
}

export function estimateEmbeddingTokens(passages: Passage[]): number {
  return passages.reduce((a, p) => a + estimateTokens(embedText(p)), 0);
}

/**
 * Embed what is missing and return the full set for these passages, stale
 * rows dropped. Does not save; the caller decides.
 */
export async function updateEmbeddings(passages: Passage[], embedder: Embedder, existing: EmbeddingSet | null): Promise<{ set: EmbeddingSet; embedded: number; tokens: number }> {
  const todo = missingPassages(passages, existing);
  const { vectors, tokens } = todo.length ? await embedder.embedDocuments(todo.map(embedText)) : { vectors: [], tokens: 0 };
  const merged = new Map<string, Float32Array>();
  todo.forEach((p, i) => merged.set(contentHash(p), vectors[i]));
  for (const p of passages) {
    const h = contentHash(p);
    if (!merged.has(h) && existing?.vectors.has(h)) merged.set(h, existing.vectors.get(h)!);
  }
  return { set: { embedder: embedder.id, dims: embedder.dims, vectors: merged }, embedded: todo.length, tokens };
}

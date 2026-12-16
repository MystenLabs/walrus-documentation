// Build the real BM25 index for the Walrus docs at build time, using the
// vendored @sui-docs/assistant indexer against this repo's own content/.
// Writes site/src/assistant/_walrus-index.json, which /api/ask imports.
//
//   tsx src/scripts/build-walrus-index.ts
//
// Defensive: on any failure it writes an empty index and exits 0, so it never
// breaks the Docusaurus build.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSiteIndex } from "../assistant/index/build";

const here = dirname(fileURLToPath(import.meta.url)); // site/src/scripts
const content = join(here, "..", "..", "..", "content"); // repo content/
const roots: Record<string, string> = {
  walrus: join(content, "walrus"),
  oyster: join(content, "oyster"),
  "walrus-memory": join(content, "walrus-memory"),
};
const out = join(here, "..", "assistant", "_walrus-index.json");

let passages: unknown[] = [];
try {
  const index = buildSiteIndex("walrus", roots, "/tmp/walrus-assistant-data", process.env);
  passages = index.passages;
  for (const m of index.missing) console.warn(`[walrus-index] ${m.section}: no content at ${m.root}`);
  console.log(`[walrus-index] ${passages.length} passages from ${index.sources.map((s) => s.section).join(", ")}`);
} catch (err) {
  console.warn(`[walrus-index] build failed, writing empty index: ${err instanceof Error ? err.message : err}`);
}
try {
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(passages));
  console.log(`[walrus-index] wrote ${passages.length} passages -> ${out}`);
} catch (err) {
  console.warn(`[walrus-index] could not write index: ${err instanceof Error ? err.message : err}`);
}
process.exitCode = 0;

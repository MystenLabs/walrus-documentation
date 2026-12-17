// Build the real BM25 index for the Walrus docs at build time, using the
// @mystenlabs/docs-assistant indexer against this repo's own content/.
// Writes site/src/walrus-index.json, which /api/ask imports.
//
//   tsx src/scripts/build-walrus-index.ts
//
// Defensive: on any failure it writes an empty index and exits 0, so it never
// breaks the Docusaurus build.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSiteIndex } from "@mystenlabs/docs-assistant/index/build";
import { syncRepo } from "@mystenlabs/docs-assistant/index/fetch";
import { syncWeb } from "@mystenlabs/docs-assistant/index/web";
import { SITES, cloneDir, sectionRoot } from "@mystenlabs/docs-assistant/sites";

const here = dirname(fileURLToPath(import.meta.url)); // site/src/scripts
const content = join(here, "..", "..", "..", "content"); // repo content/
const dataDir = "/tmp/walrus-assistant-data";
const roots: Record<string, string> = {
  walrus: join(content, "walrus"),
  oyster: join(content, "oyster"),
  "walrus-memory": join(content, "walrus-memory"),
};
const out = join(here, "..", "walrus-index.json");

// Best-effort fetch of the supplementary sources (walrus.xyz, the walrus-sites
// repo) that have no local root. Defensive: any failure is logged and skipped,
// so the build still produces the core docs index and never breaks.
async function fetchSupplementary() {
  for (const sec of SITES.walrus.sections) {
    if (roots[sec.name]) continue; // the doc trees come from local content
    try {
      if (sec.repo) console.log(`[walrus-index] ${sec.name}: ${syncRepo(sec.repo, cloneDir(dataDir, sec.repo), sec.sparse)}`);
      else if (sec.web) await syncWeb(sec.web, sectionRoot(sec, dataDir), { log: (m) => console.log(`[walrus-index] ${sec.name}: ${m}`) });
    } catch (err) {
      console.warn(`[walrus-index] supplementary ${sec.name} skipped: ${err instanceof Error ? err.message.split("\n")[0] : err}`);
    }
  }
}

void (async () => {
let passages: unknown[] = [];
try {
  await fetchSupplementary();
  const index = buildSiteIndex("walrus", roots, dataDir, process.env);
  passages = index.passages;
  for (const m of index.missing) console.warn(`[walrus-index] ${m.section}: no content at ${m.root}`);
  console.log(`[walrus-index] ${passages.length} passages from ${index.sources.map((s) => `${s.section} (${s.passages})`).join(", ")}`);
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
})();

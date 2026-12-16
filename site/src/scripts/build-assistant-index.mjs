#!/usr/bin/env node
/**
 * Build-time index for the Ask AI test function (site/api/ask.ts).
 *
 * TEST SCAFFOLD. This is a stand-in for the real retrieval pipeline in
 * `@sui-docs/assistant` (a private package in MystenLabs/docs-data-dashboard),
 * so the Vercel-native shape can be exercised on a preview before that package
 * is shared. It reads the committed docs under `content/`, splits each page into
 * passages, and writes them to `static/assistant-index.json`, which Docusaurus
 * serves as a static asset. The function fetches that asset at cold start.
 *
 * It is deliberately defensive: any error still writes a valid (possibly empty)
 * index and exits 0, so it can sit in the production `build:prep` chain without
 * ever breaking the site build.
 *
 *   node src/scripts/build-assistant-index.mjs
 */
import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { join, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";

// Resolve the docs content dir robustly, whatever the build's working directory.
function findContentRoot() {
  const candidates = [
    join(process.cwd(), "..", "content"),
    join(process.cwd(), "content"),
    fileURLToPath(new URL("../../../content", import.meta.url)), // from site/src/scripts/
  ];
  for (const c of candidates) {
    try { if (statSync(c).isDirectory()) return c; } catch { /* next */ }
  }
  return candidates[0];
}

const CONTENT = findContentRoot();
const OUT = join(process.cwd(), "static", "assistant-index.json");

// content tree -> URL base on docs.wal.app (see repo CLAUDE.md).
const TREES = [
  { dir: "walrus", base: "/docs" },
  { dir: "oyster", base: "/oyster" },
  { dir: "walrus-memory", base: "/walrus-memory" },
];

const MAX_PASSAGE_CHARS = 1500;

function walk(dir) {
  const out = [];
  let entries = [];
  try { entries = readdirSync(dir); } catch { return out; }
  for (const name of entries) {
    const full = join(dir, name);
    let s;
    try { s = statSync(full); } catch { continue; }
    if (s.isDirectory()) out.push(...walk(full));
    else if ([".md", ".mdx"].includes(extname(name))) out.push(full);
  }
  return out;
}

function stripFrontmatter(text) {
  if (text.startsWith("---")) {
    const end = text.indexOf("\n---", 3);
    if (end !== -1) return text.slice(end + 4);
  }
  return text;
}

function frontmatterTitle(raw) {
  if (!raw.startsWith("---")) return null;
  const end = raw.indexOf("\n---", 3);
  if (end === -1) return null;
  const m = raw.slice(3, end).match(/^\s*title:\s*["']?(.+?)["']?\s*$/m);
  return m ? m[1].trim() : null;
}

// Rough cleanup: drop import lines, JSX tags, and MDX expressions so passages
// read as prose. Good enough for a test retriever.
function clean(text) {
  return text
    .replace(/^import .*$/gm, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\{[^}]*\}/g, " ")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\r/g, "");
}

function titleOf(text, fallback) {
  const h1 = text.match(/^#\s+(.+)$/m);
  return (h1 ? h1[1] : fallback).trim();
}

function urlOf(base, treeDir, file) {
  let rel = relative(join(CONTENT, treeDir), file).replace(/\\/g, "/");
  rel = rel.replace(/\.(md|mdx)$/i, "").replace(/\/index$/i, "").replace(/^index$/i, "");
  return (base + (rel ? "/" + rel : "")).replace(/\/+$/, "") || base;
}

// Split a page into passages on H2 boundaries, each capped in length.
function passagesFor(url, title, body) {
  const sections = body.split(/\n(?=##\s)/g);
  const out = [];
  for (const section of sections) {
    const text = section.replace(/\s+\n/g, "\n").replace(/[ \t]+/g, " ").trim();
    if (text.length < 40) continue;
    for (let i = 0; i < text.length; i += MAX_PASSAGE_CHARS) {
      out.push({ url, title, text: text.slice(i, i + MAX_PASSAGE_CHARS) });
    }
  }
  return out;
}

function build() {
  const passages = [];
  for (const { dir, base } of TREES) {
    for (const file of walk(join(CONTENT, dir))) {
      let raw;
      try { raw = readFileSync(file, "utf8"); } catch { continue; }
      const body = clean(stripFrontmatter(raw));
      const title = titleOf(body, frontmatterTitle(raw) || file.split("/").pop());
      const url = urlOf(base, dir, file);
      for (const p of passagesFor(url, title, body)) {
        passages.push({ id: `${passages.length}`, ...p });
      }
    }
  }
  return passages;
}

let passages = [];
try {
  passages = build();
} catch (err) {
  console.warn(`[assistant-index] build failed, writing empty index: ${err?.message ?? err}`);
}
try {
  mkdirSync(join(process.cwd(), "static"), { recursive: true });
  writeFileSync(OUT, JSON.stringify(passages));
  console.log(`[assistant-index] wrote ${passages.length} passages -> static/assistant-index.json`);
} catch (err) {
  console.warn(`[assistant-index] could not write index: ${err?.message ?? err}`);
}
process.exitCode = 0;

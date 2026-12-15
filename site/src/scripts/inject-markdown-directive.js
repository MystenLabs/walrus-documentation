// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

/**
 * Prepends the llms.txt directive to every exported markdown file.
 *
 * Runs after llms.txt generation so the index is built from clean content,
 * and before `docusaurus build` copies static/ into build/, so the directive
 * is part of the deployed .md files.
 *
 * Covers the `/markdown` mirror and the public copies under `/docs`, `/blog`,
 * `/oyster`, and `/walrus-memory`. The public copies are what a `.md` URL and
 * the middleware's `Accept: text/markdown` response serve.
 */

const fs = require("fs");
const path = require("path");

const staticDir = path.join(__dirname, "../../static");
const markdownDirs = ["markdown", "docs", "blog", "oyster", "walrus-memory"]
  .map((dir) => path.join(staticDir, dir))
  .filter((dir) => fs.existsSync(dir));
const DIRECTIVE =
  "> For the complete documentation index, see [https://docs.wal.app/llms.txt](https://docs.wal.app/llms.txt)\n\n";
const DIRECTIVE_PREFIX = "> For the complete documentation index";

function findMarkdownFiles(dir) {
  const results = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findMarkdownFiles(fullPath));
    } else if (entry.name.endsWith(".md")) {
      results.push(fullPath);
    }
  }

  return results;
}

if (markdownDirs.length === 0) {
  console.error(`❌ Markdown export directories not found under: ${staticDir}`);
  process.exit(1);
}

let injectedCount = 0;

for (const markdownDir of markdownDirs) {
  for (const filePath of findMarkdownFiles(markdownDir)) {
    const content = fs.readFileSync(filePath, "utf8");
    if (!content.trim()) continue;
    if (content.startsWith(DIRECTIVE_PREFIX)) continue;

    fs.writeFileSync(filePath, DIRECTIVE + content, "utf8");
    injectedCount++;
  }
}

console.log(`  Injected llms.txt directive into ${injectedCount} markdown files`);

// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

// Points each built page at its markdown version:
//   <link rel="alternate" type="text/markdown" href="/docs/getting-started.md">
//
// Agents that fetch a page without asking for markdown (Codex reads pages with
// curl) get the HTML, and often only part of it. The link sits in <head>, which
// they read first, and names the file that holds the whole page as markdown.
//
// Runs after the build, once the markdown exists, and links only pages whose
// markdown file is in the output, so no link leads to a 404.
//   node src/scripts/link-markdown-alternates.mjs [buildDir] [markdownRoot]
// markdownRoot is where the build keeps the .md files, relative to buildDir
// (docs.wal.app keeps them beside the pages, so it's empty here).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MARKER = 'type="text/markdown"';

function* htmlFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* htmlFiles(full);
    else if (entry.name.endsWith('.html')) yield full;
  }
}

/** The route a built HTML file serves: docs/a/index.html and docs/a.html are both /docs/a. */
export function routeOf(buildDir, file) {
  const rel = path.relative(buildDir, file).split(path.sep).join('/');
  const route = rel.replace(/(^|\/)index\.html$/, '').replace(/\.html$/, '');
  return `/${route}`.replace(/\/$/, '');
}

export function linkMarkdownAlternates(buildDir, markdownRoot = '') {
  let linked = 0;
  for (const file of htmlFiles(buildDir)) {
    const route = routeOf(buildDir, file);
    if (!route || route === '/404') continue;
    if (!fs.existsSync(path.join(buildDir, markdownRoot, `${route}.md`))) continue;
    const html = fs.readFileSync(file, 'utf8');
    if (html.includes(MARKER) || !html.includes('</head>')) continue;
    const tag = `<link rel="alternate" ${MARKER} href="${route}.md">`;
    fs.writeFileSync(file, html.replace('</head>', `${tag}</head>`));
    linked++;
  }
  return linked;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const buildDir = path.resolve(process.argv[2] || 'build');
  const n = linkMarkdownAlternates(buildDir, process.argv[3] || '');
  console.log(`Linked ${n} pages to their markdown`);
}

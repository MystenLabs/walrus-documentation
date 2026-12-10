// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

// Tests link-markdown-alternates.mjs on a small build tree.
//   node --test src/scripts/test-markdown-alternates.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { linkMarkdownAlternates, routeOf } from './link-markdown-alternates.mjs';

const PAGE = '<!doctype html><html><head><title>t</title></head><body></body></html>';

function tree(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md-alt-'));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), content);
  }
  return dir;
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), 'utf8');

test('routeOf reads the route from either output layout', () => {
  assert.equal(routeOf('/b', '/b/docs/a/index.html'), '/docs/a');
  assert.equal(routeOf('/b', '/b/docs/a.html'), '/docs/a');
  assert.equal(routeOf('/b', '/b/index.html'), '');
});

test('links a page whose markdown is beside it, and only that page', () => {
  const dir = tree({
    'docs/a/index.html': PAGE,
    'docs/a.md': '# A',
    'blog/index.html': PAGE,
    'index.html': PAGE,
    '404.html': PAGE,
  });
  assert.equal(linkMarkdownAlternates(dir), 1);
  assert.match(read(dir, 'docs/a/index.html'), /<link rel="alternate" type="text\/markdown" href="\/docs\/a.md"><\/head>/);
  assert.equal(read(dir, 'blog/index.html'), PAGE);
  assert.equal(read(dir, 'index.html'), PAGE);
});

test('finds the markdown under a separate root, and links the public .md URL', () => {
  const dir = tree({ 'guides/b.html': PAGE, 'markdown/guides/b.md': '# B' });
  assert.equal(linkMarkdownAlternates(dir, 'markdown'), 1);
  assert.match(read(dir, 'guides/b.html'), /href="\/guides\/b.md"/);
});

test('running twice adds the link once', () => {
  const dir = tree({ 'docs/a/index.html': PAGE, 'docs/a.md': '# A' });
  linkMarkdownAlternates(dir);
  assert.equal(linkMarkdownAlternates(dir), 0);
  assert.equal(read(dir, 'docs/a/index.html').split('text/markdown').length, 2);
});

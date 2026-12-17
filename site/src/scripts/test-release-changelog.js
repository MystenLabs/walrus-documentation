// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

/**
 * Unit tests for release-changelog.js.
 *
 * Run: node --test src/scripts/test-release-changelog.js
 */

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  changelogPath,
  changelogSection,
  fetchChangelogSection,
  listsChanges,
} = require("./release-changelog.js");

const CHANGELOG = [
  "# memwal",
  "",
  "## 0.2.4",
  "",
  "### Added",
  "",
  "- `RestoreResult` gains `source_capped`.",
  "",
  "## 0.2.3",
  "",
  "- `RecallResult` gains `degraded`.",
  "",
  "## 0.2.0",
  "",
  "Unreleased.",
  "",
].join("\n");

test("changelogPath maps Walrus Memory packages and nothing else", () => {
  assert.equal(
    changelogPath("editorial/memwal-python-v0.2.4.md"),
    "packages/python-sdk-memwal/CHANGELOG.md",
  );
  assert.equal(changelogPath("editorial/memwal-sdk-v0.1.15.md"), "packages/sdk/CHANGELOG.md");
  assert.equal(changelogPath("editorial/walrus-v1.62.0.md"), null);
  assert.equal(changelogPath("editorial/walrus-sites-v2.12.0.md"), null);
});

test("changelogSection returns only the version's section", () => {
  assert.equal(
    changelogSection(CHANGELOG, "0.2.4"),
    "### Added\n\n- `RestoreResult` gains `source_capped`.",
  );
  assert.equal(changelogSection(CHANGELOG, "0.2.3"), "- `RecallResult` gains `degraded`.");
  assert.equal(changelogSection(CHANGELOG, "0.2.0"), "Unreleased.");
  assert.equal(changelogSection(CHANGELOG, "0.2"), "");
  assert.equal(changelogSection(CHANGELOG, "0.1.5"), "");
  assert.equal(changelogSection("## [1.0.0] - 2026-01-01\n\n- x\n", "1.0.0"), "- x");
});

test("listsChanges needs a list item", () => {
  assert.equal(listsChanges("Release memwal Python SDK v0.2.4"), false);
  assert.equal(listsChanges("---\n#### Full Log: https://example.com"), false);
  assert.equal(listsChanges(changelogSection(CHANGELOG, "0.2.0")), false);
  assert.equal(listsChanges(changelogSection(CHANGELOG, "0.2.4")), true);
  assert.equal(listsChanges("1. First change"), true);
});

test("fetchChangelogSection reads the file at the tag", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => CHANGELOG };
  });
  const section = await fetchChangelogSection(
    {
      repo: "MystenLabs/walrus-memory",
      editorialFile: "editorial/memwal-python-v0.2.4.md",
      tag: "memwal-python@0.2.4",
      version: "0.2.4",
    },
    "token123",
  );
  assert.equal(section, "### Added\n\n- `RestoreResult` gains `source_capped`.");
  assert.equal(
    calls[0].url,
    "https://api.github.com/repos/MystenLabs/walrus-memory/contents/" +
      "packages/python-sdk-memwal/CHANGELOG.md?ref=memwal-python%400.2.4",
  );
  assert.equal(calls[0].init.headers.Authorization, "token token123");
});

test("fetchChangelogSection skips products without a CHANGELOG", async (t) => {
  const fetchMock = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("should not fetch");
  });
  const section = await fetchChangelogSection({
    repo: "MystenLabs/walrus",
    editorialFile: "editorial/walrus-v1.62.0.md",
    tag: "mainnet-v1.62.0",
    version: "1.62.0",
  });
  assert.equal(section, "");
  assert.equal(fetchMock.mock.callCount(), 0);
});

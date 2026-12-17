// Copyright (c) Walrus Foundation
// SPDX-License-Identifier: Apache-2.0

/**
 * Reads the package CHANGELOG section for a release, at the release tag.
 *
 * Some packages publish a GitHub release whose body only announces the
 * version (the Walrus Memory Python SDK's is "Release memwal Python SDK
 * v0.2.4") while the package CHANGELOG at the tag lists the user-facing
 * changes. generate-release-notes.js drops unlinked changes once an editorial
 * summary exists, so the summary has to carry them; this module gives the
 * drafter that CHANGELOG section to write from.
 *
 * Used by generate-editorial-summaries.mjs.
 */

// Editorial slug prefix (the file name without -v<version>.md) to the
// CHANGELOG path in the release's repository.
const CHANGELOG_PATHS = {
  "memwal-python": "packages/python-sdk-memwal/CHANGELOG.md",
  "memwal-sdk": "packages/sdk/CHANGELOG.md",
  "memwal-mcp": "packages/mcp/CHANGELOG.md",
  "memwal-openclaw": "packages/openclaw-memory-memwal/CHANGELOG.md",
};

function changelogPath(editorialFile) {
  const slug = editorialFile.replace(/^.*\//, "").replace(/-v\d+\.\d+\.\d+\.md$/, "");
  return CHANGELOG_PATHS[slug] ?? null;
}

// True when the text lists at least one change as a Markdown list item.
function listsChanges(text) {
  return /^\s*(?:[-*+]|\d+\.)\s+\S/m.test(text || "");
}

// The section under the `## <version>` heading (also `## [0.2.4]`,
// `## v0.2.4`, or `## 0.2.4 - 2026-12-03`), up to the next `## ` heading.
function changelogSection(changelog, version) {
  const lines = (changelog || "").split("\n");
  const escaped = version.replace(/\./g, "\\.");
  const heading = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$)`);
  const start = lines.findIndex((line) => heading.test(line));
  if (start === -1) return "";
  let end = lines.findIndex((line, i) => i > start && /^##\s/.test(line));
  if (end === -1) end = lines.length;
  return lines.slice(start + 1, end).join("\n").trim();
}

// Fetches the CHANGELOG at the tag through the GitHub contents API and returns
// the section for the version, or "" when the file or the section is missing.
async function fetchChangelogSection({ repo, editorialFile, tag, version }, token) {
  const file = changelogPath(editorialFile);
  if (!file || !repo || !tag) return "";
  const url =
    `https://api.github.com/repos/${repo}/contents/${file}` +
    `?ref=${encodeURIComponent(tag)}`;
  const headers = {
    "User-Agent": "walrus-editorial-summaries",
    Accept: "application/vnd.github.raw",
  };
  if (token) headers.Authorization = `token ${token}`;
  const res = await fetch(url, { headers });
  if (res.status === 404) return "";
  if (!res.ok) throw new Error(`GitHub API ${res.status} reading ${file} at ${tag}`);
  return changelogSection(await res.text(), version);
}

module.exports = {
  changelogPath,
  changelogSection,
  fetchChangelogSection,
  listsChanges,
};

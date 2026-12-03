# AGENTS.md

Guidance for AI coding agents working in this repository.

## What this repository is

The documentation site for Walrus, Walrus Oyster, and Walrus Memory, published at
<https://docs.wal.app>. It is a Docusaurus site under `site/` with content trees under
`content/`: `walrus/` (served under `/docs`), `oyster/` (served under `/oyster`),
`walrus-memory/` (served under `/walrus-memory`), and `blog/`. Product source code
lives in other repositories: `MystenLabs/walrus`, `MystenLabs/walrus-sites`,
`MystenLabs/oyster`, and `MystenLabs/MemWal`.

## The one rule

Check a page against the source code it describes, not against other pages. The
pages lag the code. For example, a page once said Walrus Sites header keys must
be exact paths, while site-builder matches them as glob patterns.

## Build and development commands

```bash
cd site
pnpm install                  # install dependencies (only needed once)
pnpm build                    # production build (checks broken links and anchors)
pnpm start                    # local dev server with hot reload
pnpm test:release-notes       # after any release-notes or editorial change
pnpm check:editorial          # editorial coverage check
pnpm docs:audit:summary       # site-wide docs audit
```

The build does not call the GitHub API. Content from other repositories is
tracked here and refreshed only by the `Update upstream content` workflow (or
`pnpm gen:upstream`, which needs `GITHUB_TOKEN`), which opens a pull request:
`site/src/data/skills.json`, `content/walrus/release-notes/*.mdx`,
`site/src/data/changelog.json`, the Walrus ref in `site/upstream.json` that
embedded source files are fetched from, and the client setup files under
`site/static/setup/` that docs.wal.app serves for download. Do not edit those
generated files by hand, and do not bump the pin outside a pull request.
Everything under `site/src/.generated/` is build output.

The sidebars for Oyster and Walrus Memory are tracked files. Regenerate them with
`pnpm gen:oyster-sidebar` and `pnpm gen:memory-sidebar` after adding pages.

## Release summaries

Release summaries in `editorial/` are drafted in batches by the `Editorial summaries`
workflow and reviewed in its pull request. Edit them there or by hand, in the
house format the existing files use.

- A summary appears in 3 places: `editorial/<release>.md`, the release-notes
  page under `content/walrus/release-notes/`, and the `description` of the entry
  in `site/src/data/changelog.json`. Change all 3 the same way, then run
  `pnpm test:release-notes` and confirm `changelog.json` still parses.
- `generate-release-notes.js` reads only `title` and the body from
  `editorial/*.md`. The frontmatter `description` is never rendered.
- If a phrase is wrong in many editorial files, fix the generator and the
  coverage check, not each file.
- **Conflicts with `Update upstream content`:** an upstream sync regenerates an
  entry with `"description": null` and no summary. When it conflicts with an
  open editorial PR, keep the PR's summary and take everything else from `main`.
  Afterward, `git diff origin/main` should show only the summary additions.

## Style

All documentation must follow the [Sui Documentation Style Guide](https://docs.sui.io/references/contribute/style-guide).
The most important rules are:

- **Language:** US English, second person ("you"), present tense, active voice.
- **Page titles:** Title case. **Headings:** Sentence case. Task headings use
  "How to …", the dominant form in every content tree here. Don't mix forms on
  one page.
- **Headings and anchors:** Don't add parentheticals to headings. Changing a
  heading changes its anchor, so check incoming links.
- **Latin abbreviations:** Do not use `e.g.`, `i.e.`, or `etc.`. Write "for example",
  "that is", or rephrase.
- **Word choices:** Use "might" (not "may"), "through" (not "via"), "because"
  (not causal "since"). Use numerals for counts. Write "Seal", not "SEAL".
- **Punctuation:** Oxford commas are mandatory. No exclamation marks.
- **Sentence starters:** Do not begin sentences with "Note" or "Please note".
- **Admonitions:** Use `:::info`, `:::tip`, `:::warning` (Docusaurus syntax).
  Content must be complete sentences.
- **Code blocks:** Use triple backticks with a language identifier. Introduce with
  descriptive text. Align inline comments within code blocks. Don't put shell
  variables such as `$OYSTER_URL` inside Python or JavaScript examples.
- **Links:** Use relative paths for internal links (for example,
  `/docs/operator-guide/storage-node`).
- **Tabs:** Use `<Tabs>` and `<TabItem>` (globally available, no import needed) for
  Testnet/Mainnet differences or prerequisites checklists. Wrap in
  `<div className="outlined-tabs">` for the outlined style.

## Reviewing automated pull requests

Several bots open PRs here. Their known failure modes:

- **Broken-anchor fixes** often flag anchors that work. Most headings declare an
  explicit `{#id}` (for example, `{#fund-sui-account}` in
  `content/walrus/getting-started/index.mdx`). `grep -rn '{#the-id}' content`
  before accepting one, and check that the link text still matches the target.
- **CLI flag renames** must use the tool's own flags. `cosign` is not the Walrus
  CLI; its `verify` and `verify-blob` commands take `--key`.
- **Aggregator cache updates** (`site/static/operators.json`) are measurement
  data. Only operators can verify the values.
- Closing a bot PR without merging tells the bot not to propose that edit again.
- Don't link internal dashboards or private tools in PR descriptions; this repo
  is public.

## Facts that are easy to get wrong

- Deleting a deletable blob returns its storage resource for reuse. It doesn't
  refund the write fee.
- Storage can't be bought more than 53 epochs ahead. `--permanent` blobs still
  expire.
- The Walrus client pays from coin objects, not address balances, until
  [Walrus PR 3977][walrus-3977] ships. The Getting Started coin-splitting step depends on this.
- site-builder: `deploy` both publishes and updates. It writes `object_id` to
  `dist/ws-resources.json` unless `--ws-resources PATH` is passed. Header keys
  are glob patterns, and the most specific match wins.
- Oyster's S3 API returns the S3 error code `NotModified`. The bare 304 comes from
  its JSON API. Creating S3 access keys needs an admin key, not just an API key.
- Walrus Memory's dashboard panel is **Delete pre-migration memories**. It lists
  only memories written before the security migration.

## Commit messages

[Conventional commits](https://www.conventionalcommits.org/): `docs:`, `fix:`,
`build:`, `chore:`, `ci:`.

[walrus-3977]: https://github.com/MystenLabs/walrus/pull/3977

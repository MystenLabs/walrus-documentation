---
title: OpenCode
description: >-
  Add portable Walrus Memory to OpenCode through the Walrus Memory MCP server.
  OpenCode supports MCP-only installation with proactive memory tools.
keywords:
  - MCP
  - OpenCode
  - Walrus Memory
  - Walrus Memory
  - memory tools
goal:
  description: Add the Walrus Memory MCP server to OpenCode, authenticate with your account credentials, and verify memory tools are available in your OpenCode session.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 200
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - How do I add Walrus Memory to OpenCode?
  - How do I configure the Walrus Memory MCP server for OpenCode?
  - Does OpenCode support the Walrus Memory plugin?
answer: >-
  To add Walrus Memory to OpenCode, configure the Walrus Memory MCP server in ~/.config/opencode/opencode.json as a local stdio server using npx -y @mysten-incubation/memwal-mcp. OpenCode supports MCP-only (not the plugin with lifecycle hooks). The tool descriptions make the agent save and recall proactively. Pin a default namespace by adding a MEMWAL_NAMESPACE environment variable to the server entry.
---

Add Walrus Memory to OpenCode so the agent can save and recall durable facts. OpenCode uses the **MCP server** (the memory tools); the automatic-memory plugin hooks are available on [Claude Code](/walrus-memory/mcp/claude-code), [Codex](/walrus-memory/mcp/codex), [Cursor](/walrus-memory/mcp/cursor), and [Antigravity](/walrus-memory/mcp/antigravity).

<div className="outlined-tabs">

<Tabs>
<TabItem value="prereq" label="Prerequisites">

- [x] Node.js 22.23.4+ (22.x), 24.22.1+ (24.x), or 26.12.1+ (26.x)
- [x] A Walrus Memory account. The first memory tool call opens a browser sign-in (`memwal_login`).

</TabItem>
</Tabs>

</div>

## How to add Walrus Memory to OpenCode

Add the server to `~/.config/opencode/opencode.json` as a local (stdio) MCP server:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/mcp/opencode.md" target="_blank" className="code-source-link">Source: mcp/opencode.md</a>

```json
{
  "mcp": {
    "memwal": {
      "type": "local",
      "command": ["npx", "-y", "@mysten-incubation/memwal-mcp"],
      "enabled": true
    }
  }
}
```

To pin a default namespace, add an `environment` block with `MEMWAL_NAMESPACE` to the `memwal` server entry in `opencode.json`:

```json
{
  "mcp": {
    "memwal": {
      "type": "local",
      "command": ["npx", "-y", "@mysten-incubation/memwal-mcp"],
      "enabled": true,
      "environment": { "MEMWAL_NAMESPACE": "<name>" }
    }
  }
}
```

Replace `<name>` with your namespace. Restart OpenCode, then ask the agent to run `memwal_login` on first use.

## Which memory tools are available?

| Tool | Description |
|------|-------------|
| `memwal_remember` | Save a durable fact (preference, decision, constraint, identity). |
| `memwal_remember_bulk` | Save several distinct facts in one call. |
| `memwal_recall` | Semantic search across stored memories for relevant context. |
| `memwal_analyze` | Extract and save multiple facts from a passage of text. |
| `memwal_restore` | Rebuild the search index from Walrus (recovery). |
| `memwal_health` | Fast connectivity check. |
| `memwal_login` / `memwal_logout` | Connect or disconnect this client. |

The tool descriptions tell the agent to recall proactively, and to save proactively only when automatic memory is on. See [Reference](/walrus-memory/mcp/reference) for full parameters.

## How to verify the memory tools work

Ask the agent what MCP tools it has available. For example, send this prompt:

```text
List the MCP tools you have available.
```

You should see the `memwal_*` tools. Ask the agent to remember a durable fact, for example:

```text
Remember that I prefer TypeScript for new projects.
```

Confirm the agent saves the fact with `memwal_remember`.

## How to fix common problems

- **Tools missing**: restart OpenCode after editing `opencode.json`.
- **Not signed in**: ask the agent to run `memwal_login`, approve in the browser, then retry.
- **`memwal_recall` returns nothing although you saved before**: ask the agent to run the `memwal_restore` tool for your namespace to rebuild the search index from Walrus.

## Environment variables in opencode.json

Set environment variables for the `memwal` server in the `environment` object of its entry in `opencode.json`. The MCP package's own OpenCode example uses the same key and pins the version and client label:

```json
{
  "mcp": {
    "memwal": {
      "type": "local",
      "command": ["npx", "-y", "@mysten-incubation/memwal-mcp@0.2.1", "--label", "OpenCode"],
      "environment": {
        "MEMWAL_NAMESPACE": "work"
      },
      "enabled": true
    }
  }
}
```

Walrus Memory reads only exact variable names. It ignores a misspelled name without warning.

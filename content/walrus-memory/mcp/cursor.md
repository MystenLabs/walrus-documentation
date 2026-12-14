---
title: Cursor
description: >-
  Add portable Walrus Memory to Cursor through the Walrus Memory MCP server.
  Install as a plugin with automatic memory hooks or as MCP-only for just the memory tools.
keywords:
  - MCP
  - Cursor
  - Walrus Memory
  - Walrus Memory
  - plugin
  - automatic memory
  - lifecycle hooks
  - mcp.json
goal:
  description: Add Walrus Memory to Cursor as a plugin with lifecycle hooks or as a standalone MCP server, authenticate with your account credentials, and verify persistent recall is working across Cursor sessions.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 300
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - How do I add Walrus Memory to Cursor?
  - How do I install the Walrus Memory plugin on Cursor?
  - Does Cursor support Walrus Memory lifecycle hooks?
answer: >-
  To add Walrus Memory to Cursor, install the Walrus Memory plugin by copying it into ~/.cursor/plugins/local/memwal with npx degit. That copy brings the MCP server and the lifecycle hooks together, so automatic recall needs no extra instructions. Automatic saving stays off on a new install until you turn it on at the memwal-mcp login prompt or with memwal-mcp auto-save on. Cursor ships no plugin CLI, so the copy is the install. You can instead configure Walrus Memory as MCP-only by adding the server to ~/.cursor/mcp.json, which gives the memory tools without the hooks.
---

Add Walrus Memory to Cursor so the agent recalls context and saves durable facts. Install it as a **plugin** or as **MCP-only** (just the tools). The plugin adds lifecycle hooks, scripts that run on Cursor's own events and prompt the agent to recall memories automatically. The hooks also prompt automatic saves after you turn on automatic saving, which a new install asks you to confirm at login or through `memwal-mcp auto-save on`.

<div className="outlined-tabs">

<Tabs>
<TabItem value="prereq" label="Prerequisites">

- [x] Node.js 22.23.4+ (22.x), 24.22.1+ (24.x), or 26.12.1+ (26.x)
- [x] A Walrus Memory account. The first memory tool call opens a browser sign-in (`memwal_login`).

</TabItem>
</Tabs>

</div>

## How to add Walrus Memory to Cursor

<Tabs groupId="code">
  <TabItem value="Plugin (recommended)" label="Plugin (recommended)">
    Cursor loads plugins from `~/.cursor/plugins/local/<name>/`. Copy the plugin (MCP server + lifecycle hooks) into that directory:
    ```bash
    npx -y degit MystenLabs/MemWal/packages/mcp/plugin ~/.cursor/plugins/local/memwal
    ```
    Append `--force` when you reinstall over an existing copy.

    Fully quit and reopen Cursor (`Cmd+Q` on macOS; closing the window is not enough). The plugin then appears under **Customize** in the sidebar, and its hooks prompt recall with no further instructions. They prompt saves you did not ask for only after you turn on automatic memory, either by answering the question `memwal-mcp login` asks in your terminal or by running `memwal-mcp auto-save on`.

    If you already added a manual `memwal` entry to `~/.cursor/mcp.json`, remove it. The plugin ships its own server and the two entries duplicate it.
  </TabItem>
  <TabItem value="MCP-only" label="MCP-only">
    Add the server to `~/.cursor/mcp.json`:
    ```json
    {
      "mcpServers": {
        "memwal": {
          "command": "npx",
          "args": ["-y", "@mysten-incubation/memwal-mcp"]
        }
      }
    }
    ```
    To pin a default namespace, pass `"--namespace", "<name>"` in `args` (or set `MEMWAL_NAMESPACE` in `env`). Restart Cursor (MCP servers load at startup), then ask the agent to run `memwal_login` on first use.

    This path gives the memory tools without the hooks, so proactive behavior is best-effort.
  </TabItem>
</Tabs>

:::note
Cursor ships no plugin CLI. Do not look for a `cursor plugin` command, and do not try to add this repository as a marketplace: importing a third-party marketplace needs a Cursor team admin. The copy above is the install.
:::

## What the plugin includes

| Component | Plugin | MCP-only |
|---|:-:|:-:|
| Walrus Memory MCP (memory tools) | ✓ | ✓ |
| Lifecycle hooks (automatic recall, and automatic save once you turn it on) | ✓ | ✗ |

## Lifecycle hooks (plugin)

The plugin runs **lifecycle hooks** on Cursor's own events:

| Hook | Cursor event | What it does |
|------|--------------|--------------|
| Session start | `sessionStart` | Tells the agent to prefer the `memwal_*` tools over any built-in or local memory feature, and whether automatic memory is on. |
| Before prompt | `beforeSubmitPrompt` | Injects a decision rubric so the agent chooses recall or save from meaning. With automatic memory off, it saves only what you ask it to save. |
| Post-tool | `postToolUse` (Bash) | On command errors, reminds the agent to recall prior fixes, and to save the resolution only when automatic memory is on. |

The hook scripts ship inside the plugin bundle (`packages/mcp/plugin/`), so the copy above installs them alongside the MCP server. The MCP-only setup gives the tools without these hooks.

## Available tools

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

## How to verify the setup

Ask the agent what MCP tools it has available, for example with the prompt `What MCP tools do you have available?`. You should see the `memwal_*` tools. Ask the agent to remember a durable fact (for example, a preferred package manager) and confirm it saves the fact with `memwal_remember`.

Cursor has no plugin CLI to list what loaded, so confirm the plugin from its logs instead. The newest folder under `~/Library/Application Support/Cursor/logs/` on macOS gets an `mcp-server-plugin-memwal-memwal.log` once the plugin loads. The `plugin-` prefix is Cursor's own naming for a plugin-scoped server.

## Troubleshooting

- **Tools missing**: restart Cursor; check the MCP connection status in Settings.
- **No plugin after restart**: confirm `~/.cursor/plugins/local/memwal` exists and holds `.cursor-plugin/plugin.json`, then fully quit and reopen Cursor and check for the log file named above.
- **`MCP rate limit: ip_active_cap` (HTTP 429), sometimes followed by 503**: too many concurrent `memwal-mcp` sessions from one machine. The usual cause is a duplicate server, where the plugin sits next to a leftover manual `memwal` entry in `~/.cursor/mcp.json`. An `mcp-server-user-memwal.log` beside the plugin log confirms it. Remove the manual entry, then list leftover processes with `pgrep -fl memwal-mcp` and close the clients still holding them before restarting Cursor.
- **Not signed in**: ask the agent to run `memwal_login`, approve in the browser, then retry.
- **`memwal_recall` returns nothing although you saved before**: run `memwal_restore <namespace>` to rebuild the index from Walrus.

## Node.js version requirements

The patch-level Node.js minimums are intentional. Each one is the minimum security-patched release in its major line: 22.23.4+ within 22.x, 24.22.1+ within 24.x, or 26.12.1+ within 26.x. The package `engines` field describes API compatibility, not the minimum security patch. For details, see the [October 2026 Node.js security release](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases).

## What is a namespace?

A namespace is a separate space for memories inside your Walrus Memory account. Every recall runs inside one account and namespace, so the agent finds only the memories saved to that namespace. Without a configured namespace, memories go to the `default` namespace.

Pin a namespace when you want to keep a client's memories in their own space, for example a `work` namespace. The agent can still pass an explicit `namespace` in a tool call, and that value always overrides the configured default. When you set both `--namespace` and `MEMWAL_NAMESPACE`, the CLI flag wins.

Check the spelling carefully. A mistyped namespace reads as empty (0 memories) instead of raising an error, and it writes new memories into a separate bucket. Call `memwal_namespaces` to list every populated namespace on the account.

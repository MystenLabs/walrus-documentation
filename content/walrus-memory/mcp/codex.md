---
title: Codex
description: Add portable Walrus Memory to OpenAI Codex as a full plugin with automatic-memory hooks via the plugin marketplace, or as a plain MCP server.
keywords:
  - MCP
  - Codex
  - Walrus Memory
  - plugin
  - automatic memory
  - marketplace
  - lifecycle hooks
  - memwal_login
goal:
  description: Add Walrus Memory to Codex as an automatic memory plugin via the marketplace or MCP-only server, authenticate with your account credentials, and confirm persistent memory is working across sessions.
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
  - How do I add Walrus Memory to Codex?
  - How do I install the Walrus Memory plugin on Codex?
  - Does Codex have a plugin marketplace for Walrus Memory?
answer: >-
  To add Walrus Memory to Codex, install the Walrus Memory plugin through the marketplace (codex plugin marketplace add MystenLabs/MemWal, then codex plugin add memwal@memwal-plugins), or add it as MCP-only by editing ~/.codex/config.toml directly. The plugin includes lifecycle hooks that reinforce automatic recall on top of the MCP tools. Automatic saving stays off on a new install until you turn it on at the memwal-mcp login prompt or with memwal-mcp auto-save on.
---

Add Walrus Memory to Codex so it recalls context and saves durable facts as you work. Install it as a **plugin** (recommended; adds automatic-memory hooks) or as **MCP-only** (just the tools).

<div className="outlined-tabs">

<Tabs>
<TabItem value="prereq" label="Prerequisites">

- [x] Node.js 22.23.4+ (22.x), 24.22.1+ (24.x), or 26.12.1+ (26.x)
- [x] A Codex CLI build with `codex plugin` support (shipped since ~April 2026; check with `codex plugin --help`) if you want the plugin install. MCP-only works on any version.
- [x] A Walrus Memory account. The first memory tool call opens a browser sign-in (`memwal_login`).

</TabItem>
</Tabs>

</div>

## How to install Walrus Memory in Codex

<Tabs groupId="code">
  <TabItem value="Plugin (recommended)" label="Plugin (recommended)">
    ### Add the marketplace and install

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/mcp/codex.md" target="_blank" className="code-source-link">Source: mcp/codex.md</a>

```bash
        codex plugin marketplace add MystenLabs/MemWal
        codex plugin add memwal@memwal-plugins
        codex plugin list
```

This registers the Walrus Memory plugin, which bundles the MCP server and the lifecycle hooks together as plugin-scoped resources. It does not write a `[mcp_servers.memwal]` block to `~/.codex/config.toml`.

Lifecycle hooks are commands that Codex runs at set points in a session: when the session starts or resumes, when you submit a prompt, and after each Bash command. They remind the agent to use the Walrus Memory tools, and when a command's output looks like an error, they suggest recalling a prior fix. The agent saves memories you did not ask it to save only after you turn on automatic memory, either by answering the question `memwal-mcp login` asks in your terminal or by running `memwal-mcp auto-save on`. See [Lifecycle hooks](#lifecycle-hooks-plugin-only) for details.

      ### Trust the plugin hooks

Codex loads plugin-bundled hooks but does not run them until you trust the definition. Run `/hooks` (or follow the startup review prompt) and trust the Walrus Memory hook commands.

      ### Restart and sign in

Restart Codex. On first use the agent runs `memwal_login` to connect your wallet.


    :::note
Older Codex CLI builds without `codex plugin` support can still get the hooks from a cloned repo:
    ```bash
    node packages/mcp/plugin/scripts/install_codex_hooks.mjs
    ```
    This merges the Walrus Memory hooks into `~/.codex/hooks.json` and registers `[mcp_servers.memwal]` in `~/.codex/config.toml`. Re-running is safe (idempotent); add `--uninstall` to remove the hooks. This path writes the hooks file directly, so it needs `[features] codex_hooks = true` (or the modern equivalent `[features] hooks = true`, already the default) rather than the plugin trust flow above.
:::
  </TabItem>
  <TabItem value="MCP-only" label="MCP-only">
    Add to `~/.codex/config.toml`:
    ```toml
    [mcp_servers.memwal]
    command = "npx"
    args = ["-y", "@mysten-incubation/memwal-mcp"]
    ```
    Restart Codex, then ask the agent to run `memwal_login` on first use. The
    tool descriptions prompt recall on their own. They prompt saves you did not
    ask for only after you turn on automatic memory.
  </TabItem>
</Tabs>

:::warning
Do not combine the plugin with a manual `[mcp_servers.memwal]` block. The plugin bundles the memwal MCP server on its own, so a manual block duplicates the server. This warning does not apply if you used the cloned-repo fallback installer instead of the plugin, because that installer writes `[mcp_servers.memwal]` directly.
:::

## What the plugin includes

| Component | Plugin | MCP-only |
|---|:-:|:-:|
| Walrus Memory MCP (memory tools) | ✓ | ✓ |
| Lifecycle hooks (automatic recall, and automatic save once you turn it on) | ✓ | ✗ |

MCP-only still recalls on its own because the tool descriptions are proactive, and it saves on its own when automatic memory is on. The plugin adds hooks that reinforce the behavior and make the agent prefer Walrus Memory over any built-in memory.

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

See [Reference](/walrus-memory/mcp/reference) for full parameters.

## Lifecycle hooks (plugin only)

| Hook | Event | What it does |
|------|-------|--------------|
| Session start | `SessionStart` | Announces that memory is active, reminds the agent to use the `memwal_*` tools, and states whether automatic memory is on. |
| User prompt | `UserPromptSubmit` | Injects a decision rubric so the agent chooses recall vs save from meaning (any language or spelling). |
| Post-tool | `PostToolUse` (Bash) | When a command errors, reminds the agent to recall prior fixes, and to save the resolution only when automatic memory is on. |

## How to verify the installation

Ask the agent what MCP tools it has available. You can use this prompt:

```text
What MCP tools do you have available?
```

You should see the `memwal_*` tools, including `memwal_remember_bulk` and `memwal_health`. Then state a durable fact and confirm the agent saves it with `memwal_remember`. For example:

```text
Remember that I prefer TypeScript for new projects.
```

## Troubleshooting

- **Tools missing**: restart Codex.
- **Duplicate `memwal` errors**: the plugin already bundles the MCP server; you likely also have a manual `[mcp_servers.memwal]` block. Remove it.
- **Hooks not firing (plugin install)**: run `/hooks` and confirm the Walrus Memory hooks are trusted, not just installed.
- **Hooks not firing (cloned-repo fallback)**: confirm `codex_hooks = true` (or the modern equivalent `hooks = true`, already the default) under `[features]` in `~/.codex/config.toml`, and that you restarted Codex.
- **`memwal_recall` returns nothing although you saved before**: run `memwal_restore <namespace>` to rebuild the index from Walrus.

## Choose a namespace for `memwal_restore`

`memwal_restore` requires a `namespace` argument. Pass the namespace that holds the memories you saved. Namespaces match exactly, with no prefix or hierarchy.

To find the value, check the `memwal` server entry in your client config:

- **`--namespace` flag:** Use the value after `--namespace` in `args`. This flag wins over the environment variable.
- **`MEMWAL_NAMESPACE` variable:** Use the value in the `env` block.
- **Neither set:** The relayer applies its own `default` namespace, so pass `default`.

If you configure a default and the agent calls `memwal_restore` without a namespace, the package fills in the configured default.

## Turn automatic memory on or off

Automatic memory controls whether the agent saves facts you did not ask it to save. The agent stores facts you explicitly ask it to save either way. Manage the setting from a terminal:

- `memwal-mcp auto-save on`: Turn automatic memory on.
- `memwal-mcp auto-save off`: Turn automatic memory off.
- `memwal-mcp auto-save`: Report the current setting.

The first time you run `memwal-mcp login` in a terminal, it asks whether to turn automatic memory on. On a new install, the agent saves nothing unprompted until you answer. Installs that predate this setting keep saving, and the login prompt asks at your next interactive sign-in.

To turn automatic memory off for one server process only, set `MEMWAL_AUTO_SAVE=0`. Turning it on requires `memwal-mcp auto-save on` or the login prompt.

Saved memories are permanent because Walrus is immutable storage. You can stop saving new memories, but you cannot delete one you already saved.

## Node.js version requirements

The Node.js minimums are security-patch levels, not API requirements. Use 22.23.4+ within 22.x, 24.22.1+ within 24.x, or 26.12.1+ within 26.x. The package `engines` field describes API compatibility, not the minimum security patch. For the reason behind these versions, see the [October 2026 Node.js security release](https://nodejs.org/en/blog/vulnerability/october-2026-security-releases).

## How the plugin launches the MCP server

With the plugin install, Codex registers the memwal MCP server as a plugin-scoped resource under `plugins.<id>.mcp_servers.*`, not as a `[mcp_servers.memwal]` block in `~/.codex/config.toml`. The plugin defines the launch command itself and runs the production `npx` server. Plugin policy can enable or disable tools, but it cannot override the command or arguments. Editing `config.toml` therefore cannot redirect the bundled server to a local binary. To point the bundled server at a different relayer, export `MEMWAL_SERVER_URL` before you launch Codex.

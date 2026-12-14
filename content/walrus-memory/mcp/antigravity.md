---
title: Antigravity
description: >-
  Add portable Walrus Memory to Antigravity through the Walrus Memory MCP server.
  Install as a plugin with automatic memory hooks or as MCP-only for just the memory tools.
keywords:
  - MCP
  - Antigravity
  - Walrus Memory
  - Walrus Memory
  - plugin
  - automatic memory
  - lifecycle hooks
  - memwal_login
  - memwal_remember
  - memwal_recall
  - memwal_restore
  - stdio
goal:
  description: Add Walrus Memory to Antigravity as a plugin with lifecycle hooks or as a standalone MCP server, authenticate with your account credentials, and verify the connection with a test recall.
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
  - How do I add Walrus Memory to Antigravity?
  - How do I install the Walrus Memory plugin on Antigravity?
  - What lifecycle hooks does the Walrus Memory Antigravity plugin provide?
answer: >-
  To add Walrus Memory to Antigravity, install Walrus Memory as a plugin by deploying to Antigravity's plugin directory using npx degit, or configure it as MCP-only by adding the server to Antigravity's MCP configuration. The plugin includes lifecycle hooks for session start, user prompt, and post-tool events that drive automatic recall and save behavior.
---

Add Walrus Memory to Antigravity so the agent recalls context and saves durable facts. Install it as a **plugin** (adds automatic-memory hooks) or as **MCP-only** (just the tools).

<div className="outlined-tabs">

<Tabs>
<TabItem value="prereq" label="Prerequisites">

- [x] Node.js 22.23.4+ (22.x), 24.22.1+ (24.x), or 26.12.1+ (26.x)
- [x] A Walrus Memory account. The first memory tool call opens a browser sign-in (`memwal_login`).

</TabItem>
</Tabs>

</div>

## How to install Walrus Memory in Antigravity

<Tabs groupId="code">
  <TabItem value="Plugin (recommended)" label="Plugin (recommended)">
    Deploy the plugin (MCP server + lifecycle hooks) into Antigravity's plugin directory:
    ```bash
    npx degit MystenLabs/MemWal/packages/mcp/plugin ~/.gemini/config/plugins/memwal
    ```
    Restart Antigravity, then ask the agent to run `memwal_login` on first use.
  </TabItem>
  <TabItem value="MCP-only" label="MCP-only">
    Add the Walrus Memory server to Antigravity's MCP configuration as a local stdio command:
    ```json
    {
      "mcpServers": {
        "memwal": {
          "command": "npx",
          "args": ["-y", "@mysten-incubation/memwal-mcp"],
          "env": { "MEMWAL_NAMESPACE": "default" }
        }
      }
    }
    ```
    Restart Antigravity, then ask the agent to run `memwal_login` on first use.
  </TabItem>
</Tabs>

## What the plugin includes

| Component | Plugin | MCP-only |
|---|:-:|:-:|
| Walrus Memory MCP (memory tools) | ✓ | ✓ |
| Lifecycle hooks (automatic recall/save) | ✓ | ✗ |

## What lifecycle hooks does the plugin provide?

| Hook | Event | What it does |
|------|-------|--------------|
| Session start | `SessionStart` | Announces that memory is active and reminds the agent to use the `memwal_*` tools. |
| User prompt | `UserPromptSubmit` | Injects a decision rubric so the agent chooses recall vs save from meaning (any language or spelling). |
| Post-tool | `PostToolUse` (Bash) | When a command errors, reminds the agent to recall prior fixes and save the resolution. |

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

## How to verify the connection

Ask the agent what MCP tools it has available. You should see the `memwal_*` tools. Ask the agent to remember a durable fact and confirm it saves the fact with `memwal_remember`. To confirm that the fact persists, ask the agent to check the save with `memwal_remember_status`, then recall it and check that `memwal_recall` returns it. If the status never completes, ask the agent to run `memwal_health` to check connectivity.

## Troubleshooting

- **Tools missing**: restart Antigravity after installation.
- **Not signed in**: ask the agent to run `memwal_login`, approve in the browser, then retry.
- **`memwal_recall` returns nothing although you saved before**: ask the agent to run `memwal_restore` with the `namespace` you saved to. The tool rebuilds the index from Walrus. If the call omits `namespace`, it uses the configured default namespace. See [Choose a memory namespace](#choose-a-memory-namespace).

## Choose a memory namespace

Every recall runs inside one account and namespace. The `MEMWAL_NAMESPACE` value in the MCP-only config sets the default namespace. The package injects it into `memwal_remember`, `memwal_remember_bulk`, `memwal_recall`, `memwal_analyze`, and `memwal_restore` calls that do not already carry one. To keep this client's memories in their own space, set a distinct name such as `work` or `project-x`. Avoid keeping everything in `default` after early testing.

You can also pass `"--namespace", "<name>"` in `args`. The CLI flag wins over the environment variable. An explicit `namespace` in a tool call always overrides the configured default. If you set neither, the relayer applies its own `default` namespace.

## Confirm that a saved fact persists

`memwal_remember` returns at accept with a `job_id`, before Walrus stores the fact, so an empty recall right after a save is expected. Settle the save with `memwal_remember_status`, passing the `job_id`, and treat the fact as saved only when the tool returns a `blob_id`. While the job is still uploading, call `memwal_remember_status` again instead of re-sending the fact, because a second `memwal_remember` queues a duplicate.

The bridge package updates itself, but a relayer does not, so the relayer you connect to might not serve `memwal_remember_status`. In that case the bridge replies that the tool is not offered and lists the tools that are available.

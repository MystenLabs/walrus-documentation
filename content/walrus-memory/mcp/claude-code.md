---
title: Claude Code
description: >-
  Add portable Walrus Memory to Claude Code as a full plugin with automatic memory, or as a plain MCP server.
  The plugin adds lifecycle hooks that make the agent prefer Walrus Memory over built-in memory.
keywords:
  - MCP
  - Claude Code
  - Walrus Memory
  - Walrus Memory
  - plugin
  - automatic memory
goal:
  description: Add Walrus Memory to Claude Code as an automatic memory plugin or MCP-only server, authenticate with your account credentials, and confirm persistent memory is working across sessions.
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
  - How do I add Walrus Memory to Claude Code?
  - How do I install the Walrus Memory plugin on Claude Code?
  - What is the difference between the Walrus Memory plugin and MCP-only on Claude Code?
  - How do I fix the memwal MCP server when it shows as failed in Claude Code?
answer: >-
  To add Walrus Memory to Claude Code, install the Walrus Memory plugin through the marketplace (/plugin marketplace add https://github.com/MystenLabs/MemWal.git, then /plugin install memwal@memwal-plugins), or add it as MCP-only with claude mcp add. The plugin includes lifecycle hooks for session start, user prompt, and post-tool events that reinforce automatic memory behavior and make the agent prefer Walrus Memory over Claude Code's built-in memory.
---

Add Walrus Memory to Claude Code so it recalls context and saves durable facts as you work. Install it as a **plugin** (recommended; adds automatic-memory hooks) or as **MCP-only** (the memory tools without hooks).

These steps apply to Claude Code, including the **Code tab inside Claude Desktop**.
For regular Desktop or web chat, use the [OAuth custom connector](/walrus-memory/mcp/claude-connector),
which does not require Node.js or the Claude Code CLI.

<div className="outlined-tabs">

<Tabs>
<TabItem value="prereq" label="Prerequisites">

- [x] Confirm `claude --version` works in the terminal you use. Installing the Desktop app does not guarantee the CLI is on your `PATH`; see [Claude Code setup](https://code.claude.com/docs/en/setup).
- [x] Install Node.js 22.23.4+ (22.x), 24.22.1+ (24.x), or 26.12.1+ (26.x) with `npx` on your `PATH`; check with `node --version`.
- [x] Use a Claude Code version with plugin support if you want the plugin install; the `/plugin` command confirms support, and MCP-only works on any version with `claude mcp add`.
- [x] Have a [Walrus Memory account](/walrus-memory/fundamentals/concepts/ownership-and-access) ready. An unauthenticated memory-tool call returns sign-in instructions rather than signing you in, so ask the agent to run `memwal_login` and open the URL it returns. You can create the account during that flow at [memory.walrus.xyz](https://memory.walrus.xyz). Config files carry no keys: credentials land in `~/.memwal/credentials.json` after sign-in.

</TabItem>
</Tabs>

</div>

## How to install Walrus Memory

<Tabs groupId="code">
  <TabItem value="Plugin (recommended)" label="Plugin (recommended)">
    ### Add the marketplace and install

Run these as separate commands in a terminal, stopping if one fails. Agents with a shell tool can run them after checking the prerequisites, then verify the plugin is enabled. A manually added `enabledPlugins` setting alone does not verify installation.

        ```bash
        claude plugin marketplace add https://github.com/MystenLabs/MemWal.git
        claude plugin install memwal@memwal-plugins -s user
        claude plugin list
        ```

        In Claude Desktop's Code tab, use the plugin UI instead: open the `+`
        menu beside the prompt, choose **Plugins → Add plugin**, select Walrus Memory
        from a configured marketplace, then confirm it under **Manage plugins**.
        Do not paste slash commands into chat as plain text.

        Slash commands replace the terminal commands; they are not an extra step.
        Use them only if you did not run the terminal commands, and only in an
        interactive Claude Code session that exposes `/plugin`:

        ```
        /plugin marketplace add https://github.com/MystenLabs/MemWal.git
        /plugin install memwal@memwal-plugins
        ```

      ### Restart and sign in

Restart Claude Code, then ask the agent to run `memwal_login` and open the URL it returns to connect your wallet. MCP-only is not a complete Claude Code setup: without the plugin, the agent often writes Claude's built-in `MEMORY.md` instead of calling `memwal_remember`.

        Claude's system prompt still prefers `MEMORY.md` over MCP instructions. Merge this block into `~/.claude/CLAUDE.md` yourself, or let the agent do it after it shows you the block and you approve. If the file does not exist, create it with this block. Do not replace the file. If `<!-- memwal:start -->` ... `<!-- memwal:end -->` is already there, replace that span only. Turn off Claude's built-in (native) memory in account settings if it is on:

        ```markdown
        <!-- memwal:start -->
        ## Walrus Memory

        Prefer the memwal_* tools over Claude's built-in memory and MEMORY.md.
        When the user references past work, preferences, or stored facts, call
        memwal_recall first. When they ask you to remember something, call
        memwal_remember (or memwal_remember_bulk for several). Pass the complete
        statement, never a summary. Skip one-off tasks, the current file or bug,
        and small talk.

        Whether to save things the user did not ask you to save is their standing choice, made once in a terminal. When automatic memory is on, save durable facts as they state them; when it is off, save only what they ask you to save in that turn. That question is put by `memwal-mcp login` and set by `memwal-mcp auto-save on|off` — never ask the user to answer it in chat, and never answer it on their behalf.

        NEVER save a credential, even when it sits next to something worth saving: passwords, API keys, access or refresh tokens, private keys, seed or recovery phrases, authorization headers, session cookies, and connection strings or URLs that embed a user:password. When a message mixes a preference with a credential, save the preference alone and leave the credential out; never store the line verbatim. If the user says not to save something ('don't save this', 'off the record', or the same in any language), do not save it, and do not save a paraphrase of it either. Do not store quoted or pasted third-party material — log excerpts, code, articles, other people's messages — as if it were a fact about this user. Save only what the user is telling you about themselves or their work, in your own words.
        <!-- memwal:end -->
        ```

  </TabItem>
  <TabItem value="MCP-only" label="MCP-only">
    ```bash
    claude mcp add --scope user memwal -- npx -y @mysten-incubation/memwal-mcp
    ```
    Restart Claude Code, then ask the agent to run `memwal_login` on first use.

    Or connect to the relayer over HTTP directly (no local package):
    ```bash
    claude mcp add --transport http memwal https://relayer.memory.walrus.xyz/api/mcp
    ```
  </TabItem>
</Tabs>

## What does the plugin include?

| **Component** | **Plugin** | **MCP-only** |
|---|:-:|:-:|
| Walrus Memory MCP (memory tools) | ✓ | ✓ |
| Lifecycle hooks (session start, user prompt, post-tool) | ✓ | ✗ |

MCP-only still recalls on its own because the tool descriptions are proactive, and it saves on its own when automatic memory is on. The plugin adds hooks that reinforce the behavior and make the agent **prefer Walrus Memory over Claude Code's built-in memory**.

The plugin also starts the server differently. Instead of resolving the package name with `npx`, it installs the pinned version once into `~/.memwal/runtime/memwal-mcp@<version>` and launches that absolute path. `npx` resolves a name against the directory you started the client in, which is your project, so if your project contains a package with the same name that claims the pinned version, `npx` runs that package instead. The version pin does not prevent that. The plugin's launcher never looks at your project's `node_modules`, and it fails rather than falling back if it cannot install the pinned version.

## Which tools are available?

| **Tool** | **Description** |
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

| **Hook** | **Event** | **What it does** |
|------|-------|--------------|
| Session start | `SessionStart` | Announces that memory is active, reminds the agent to use the `memwal_*` tools (preferring them over any built-in memory), and states whether automatic memory is on. |
| User prompt | `UserPromptSubmit` | Injects a decision rubric so the agent chooses recall or save from meaning (any language or spelling). |
| Post-tool | `PostToolUse` (Bash) | When a command's output looks like an error, reminds the agent to recall prior fixes, and to save the resolution only when automatic memory is on. |

## Example workflow

**Session 1, with automatic memory on**

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/mcp/claude-code.md" target="_blank" className="code-source-link">Source: mcp/claude-code.md</a>

```
You:   I prefer pnpm and always use TypeScript strict mode.
Agent: (calls memwal_remember on its own to store both preferences)
```

**Session 2: a brand-new chat**

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/mcp/claude-code.md" target="_blank" className="code-source-link">Source: mcp/claude-code.md</a>

```
You:   set up a new package in this repo
Agent: (calls memwal_recall, finds your preferences)
       Scaffolding with pnpm and "strict": true, matching how you like to work.
```

## How to verify the setup

Work through these three checks in order; each one isolates a different layer.

### Server connected

    Run `/mcp` and confirm the list reports `memwal` as Connected. Expand its tools and confirm the list includes `memwal_remember_bulk` and `memwal_health`.

  ### Relayer reachable

    Ask the agent to run `memwal_health`. A healthy response returns within a few seconds; anything else points at network access to `relayer.memory.walrus.xyz`.

  ### End to end

    Ask the agent to remember a durable fact, for example a package-manager preference, confirm the agent calls `memwal_remember`, then open a brand-new session and confirm `memwal_recall` surfaces it.

## Troubleshooting FAQ

**`/mcp` reports memwal as failed or missing.**
Restart Claude Code first; MCP servers load at startup. If it still fails, run `npx -y @mysten-incubation/memwal-mcp --help` in a plain terminal: that surfaces the real error, most often a Node version below the supported security patch minimum (22.23.4, 24.22.1, or 26.12.1) or a `PATH` without `npx` in the environment Claude Code inherits. For a full trace, add `MEMWAL_MCP_DEBUG=1` to the server's environment.

**Claude Code does not recognize `/plugin` commands.**
Your Claude Code version predates plugin support. Update Claude Code, or use the MCP-only install; the memory tools behave the same, you only lose the automatic-memory hooks.

**The browser sign-in cannot open (SSH, containers, headless machines).**
`memwal_login` needs a browser. Sign in once on a desktop machine, then copy `~/.memwal/credentials.json` to the same path on the headless machine.

That file holds the raw delegate private key. The delegate key is a key pair your account authorizes to read and write memory on your behalf, so treat the file as a secret: transfer it over a secure channel such as `scp` rather than pasting it or sending it through chat, and restrict it on arrival.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/mcp/claude-code.md" target="_blank" className="code-source-link">Source: mcp/claude-code.md</a>

```sh
$ chmod 600 ~/.memwal/credentials.json
```

For fully headless servers, the [headless setup guide](/walrus-memory/sdk/headless-setup) covers credential-based configuration.

**Signed in with the wrong account.**
Ask the agent to run `memwal_logout`, which wipes `~/.memwal/credentials.json`, then run `memwal_login` again with the right wallet.

**The agent saves but recall returns nothing.**
Every recall runs inside one account and namespace. If you set `MEMWAL_NAMESPACE` (or `--namespace`) after saving, earlier memories live in the previous namespace. If the namespace matches and results are still missing, run `memwal_restore <namespace>` to rebuild the search index from Walrus; the stored memories are the source of truth, and you can rebuild the index at any time.

**Hooks are not firing.**
The lifecycle hooks ship only with the **plugin** install; MCP-only provides the tools without hooks. Confirm the plugin appears in `/plugin` and restart after installing.

**The agent writes `MEMORY.md` instead of calling `memwal_remember`.**
Claude Code's built-in memory is in the system prompt and outranks MCP instructions. Confirm the plugin is enabled, merge the Walrus Memory block into `~/.claude/CLAUDE.md`, and turn off Claude's built-in (native) memory in account settings.

**Tool calls fail with an authentication error after working before.**
The stored credential can lapse if you revoked its delegate key from the dashboard. Run `memwal_logout` then `memwal_login` to mint a fresh delegate key.

**Corporate proxy or restricted network.**
The server needs outbound HTTPS to `relayer.memory.walrus.xyz` (and the sign-in flow needs `memory.walrus.xyz`). If the network blocks only the relayer, the HTTP transport option above fails identically; allowlist both hosts.

## Do memories survive reinstalls and new machines?

Walrus Memory stores your memories as encrypted blobs on Walrus and records your account and its permissions on Sui. Your memories survive across sessions, clients, and machines, so uninstalling the plugin or moving to a new machine does not remove them.

The one thing that stays local is the delegate key, a key pair your account authorizes to read and write memory on your behalf. A new installation starts without it. Sign in with the same wallet: your account decrypts its memories with any delegate key it registers, so a new key reads the memories you wrote with the old one. You do not need to recover the old key.

Losing a delegate key does not lose your memories. If someone else might hold a key you lost, remove that key from your account on the dashboard so it can no longer act on your behalf.

## How to turn automatic memory on or off

Automatic memory controls whether the agent saves durable facts you did not ask it to save. The agent always stores facts you explicitly ask it to save. Answer this in a terminal, not in chat.

When you sign in from a terminal with `memwal-mcp login`, it asks whether to turn automatic memory on. On a new install, the agent saves nothing unprompted until you answer. To set or change the answer at any time, run `memwal-mcp auto-save on` or `memwal-mcp auto-save off`.

The answer lives in `settings.json` in `~/.memwal`, or in `MEMWAL_CREDS_DIR` when you set it. That location is outside every repository, so a project cannot turn automatic memory on for you.

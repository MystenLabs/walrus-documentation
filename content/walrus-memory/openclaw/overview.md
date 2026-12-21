---
title: "NemoClaw/OpenClaw Plugin"
description: >-
  Give your OpenClaw AI agents portable, verifiable memory powered by Walrus Memory.
  The plugin adds automatic recall and capture hooks alongside optional LLM tools and CLI commands.
keywords:
  - OpenClaw
  - NemoClaw
  - Walrus Memory
  - Walrus Memory
  - agent memory
  - plugin
goal:
  description: Assess whether the OpenClaw Walrus Memory plugin fits your agent's needs, identify its key features (automatic recall, encrypted storage, user-owned), and decide whether to install it or use MCP-only.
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
  - What is the Walrus Memory plugin for OpenClaw?
  - How does Walrus Memory work with OpenClaw agents?
  - What features does the OpenClaw memory plugin provide?
answer: >-
  The Walrus Memory plugin for OpenClaw adds portable, verifiable agent memory that works alongside OpenClaw's file-based memory. It automatically recalls relevant context and captures new facts in the background using hooks, with no user action needed. Features include SEAL-encrypted storage on Walrus, cross-app memory portability, multi-agent namespace isolation, prompt injection protection, optional LLM tools (memory_search, memory_store), and CLI commands for debugging.
---

The Walrus Memory plugin adds **portable, verifiable agent memory** to OpenClaw agents. It works alongside OpenClaw's existing file-based memory, automatically recalling relevant context and capturing new facts in the background, with no user action needed. Memory is not locked to a single runtime: it operates across agents, apps, and workflows.

## Features

<Cards>
  <div className="feature-card">

**Automatic Recall**

Relevant memories are injected into the LLM's context before each conversation turn

</div>
  <div className="feature-card">

**Automatic Capture**

Facts are extracted from conversations and stored as encrypted memories after each turn

</div>
  <div className="feature-card">

**Fully Under Your Control**

Seal-encrypted, stored on Walrus, programmable permissions and explicit ownership over your data

</div>
  <div className="feature-card">

**Portable Across Apps**

Memories stored from any Walrus Memory-connected app are accessible to your OpenClaw agent, not locked to a single provider

</div>
  <div className="feature-card">

**Multi-Agent Isolation**

Each agent gets its own memory space through namespaces, no cross-contamination

</div>
  <div className="feature-card">

**Prompt Injection Protection**

Detection and HTML escaping on both read and write paths

</div>
  <div className="feature-card">

**Agent Tools**

Optional `memory_search` and `memory_store` tools for explicit LLM control

</div>
  <div className="feature-card">

**CLI Commands**

`openclaw memwal search` and `openclaw memwal stats` for debugging and inspection

</div>
</Cards>

## When to use this

- You want your OpenClaw agents to **remember across conversations**, preferences, decisions, context
- You need **encrypted, user-owned memory** instead of plaintext files or platform-managed storage
- You want **cross-app continuity**, memories from other Walrus Memory-connected apps (chatbot, noter, researcher) surface in OpenClaw
- You're running **multiple agents** and need each to have its own isolated memory space

## Get started

To install, configure, and verify the plugin, follow [Quick Start](/walrus-memory/openclaw/quick-start). For the architecture, message flow, and how hooks compare with tools, see [How It Works](/walrus-memory/openclaw/how-it-works). For hooks, tools, CLI commands, configuration, and troubleshooting, see [Reference](/walrus-memory/openclaw/reference).

<Cards>
  <Card title="Quick Start" href="/walrus-memory/openclaw/quick-start">
    Install, configure, and verify the plugin in minutes
  </Card>
  <Card title="How It Works" href="/walrus-memory/openclaw/how-it-works">
    Architecture, message flow, hooks vs tools
  </Card>
  <Card title="Reference" href="/walrus-memory/openclaw/reference">
    Hooks, tools, CLI, configuration, and troubleshooting
  </Card>
  <Card title="Source Code" href="https://github.com/MystenLabs/MemWal/tree/main/packages/openclaw-memory-memwal">
    Browse the source on GitHub
  </Card>
</Cards>

## How does the plugin compare with MCP-only?

Walrus Memory also runs in MCP-only mode on MCP clients. The difference between a plugin and MCP-only is whether you also get lifecycle hooks:

- **MCP-only:** The agent gets the memory tools (`memwal_remember`, `memwal_recall`, and so on) on every MCP client. The tool descriptions encourage proactive use, so agents often recall on their own, and save on their own when automatic memory is on. This behavior is best effort: it varies by client and model, and on a client that ships its own memory feature, the built-in one commonly wins.
- **Plugin:** Bundles the MCP server and lifecycle hooks. The `SessionStart` hook tells the agent to prefer the `memwal_*` tools over any built-in or local memory feature, and whether automatic memory is on. Only when it is on does the hook tell the agent to save facts you did not ask it to save.

The following table summarizes the difference:

| **Capability** | **MCP-only** | **Plugin** |
|---|---|---|
| Memory tools (`memwal_remember`, `memwal_recall`, and so on) | Yes | Yes |
| Lifecycle hooks | No | Yes |
| Agent prefers `memwal_*` tools over built-in memory | Best effort, varies by client and model | Instructed by the `SessionStart` hook |

## Plugin tool names and MCP tool names

The OpenClaw plugin and the Walrus Memory MCP server use different tool names:

- **OpenClaw plugin:** Registers the optional tools `memory_search` and `memory_store`. To enable them, add them to `tools.allow` in your agent profile. Hooks work without these tools.
- **MCP server:** Exposes the `memwal_*` tools, such as `memwal_remember`, `memwal_recall`, `memwal_remember_bulk`, and `memwal_health`.

## How the plugin derives an agent's namespace

The plugin reads the OpenClaw session key for the current conversation (`ctx.sessionKey`) and derives the namespace from it. The main agent uses `defaultNamespace` (default: `"default"`), and every other agent uses its agent name:

```
Session key: "agent:researcher:uuid-456" → namespace: "researcher"
Session key: "agent:coder:uuid-789"      → namespace: "coder"
Session key: "main:uuid-123"             → namespace: "default"
```

When a sub-agent's derived namespace collides with `defaultNamespace`, the plugin uses a deterministic hashed namespace instead, so sub-agent memory stays separate from the main agent. Namespaces organize data, but they are not an onchain authorization boundary. Use separate MemWal accounts when agents require cryptographic isolation.

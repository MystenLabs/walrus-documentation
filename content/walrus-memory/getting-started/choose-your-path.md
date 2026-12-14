---
title: "Choose Your Path"
description: >-
  Walrus Memory supports several integration modes depending on how much control you need.
  Compare the Default SDK, Managed Relayer, Manual Client Flow, AI Middleware, Self-Hosted
  Relayer, and MCP Clients to pick the right path for your use case.
keywords:
  - Walrus Memory
  - Walrus Memory
  - integration modes
  - SDK
  - relayer
  - manual client
  - AI middleware
  - MCP
  - managed relayer
  - self-hosted relayer
  - MCP server
  - choose your path
goal:
  description: Compare the six integration paths (Default SDK, Managed Relayer, Manual Client Flow, AI Middleware, Self-Hosted Relayer, and MCP Clients) and pick the one that matches your trust model, tech stack, and control requirements.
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
  - What are the different ways to integrate Walrus Memory?
  - Should I use the managed relayer or self-host for Walrus Memory?
  - How do I use Walrus Memory with the Vercel AI SDK?
answer: >-
  Walrus Memory offers six integration paths: the Default SDK for quick starts, Managed Relayer
  for hosted infrastructure, Manual Client Flow for full client-side control over encryption,
  AI Middleware for Vercel AI SDK integration, Self-Hosted Relayer for complete trust boundary
  control, and MCP Clients for tool-use agents like Cursor and Claude Desktop.
---

Walrus Memory supports several integration modes depending on how much control you need. Pick the one that fits your trust model, tech stack, and control requirements: the Default SDK and managed relayer are the fastest starting point for most teams, the manual client flow and a self-hosted relayer minimize trust in the relayer, and the AI Middleware and MCP Clients match your stack if you already use the AI SDK or an MCP-aware agent.

:::tip
These paths aren't mutually exclusive. You can combine them - for example, use the **Default SDK** with the **AI Middleware**, or start with the **Managed Relayer** and move to **Self-Hosting** later. They all share the same backend and data layer.
:::

## 1. Default SDK

Use `@mysten-incubation/memwal` when you want the fastest working integration.

- relayer handles embedding, retrieval, and restore
- best starting point for most teams

Go to: [SDK Overview](/walrus-memory/sdk/overview)

## 2. Managed relayer

Use a hosted relayer, or deploy your own [self-hosted relayer](/walrus-memory/relayer/self-hosting) with access to a wallet funded with WAL and SUI.

:::note
Following endpoints are provided as public good by Walrus Foundation.
:::

| Network | Relayer URL |
| --- | --- |
| **Production** (Mainnet) | `https://relayer.memory.walrus.xyz` |
| **Staging** (Testnet) | `https://relayer.dev.memwal.ai` |

Go to: [Managed Relayer](/walrus-memory/relayer/public-relayer)

## 3. Manual client flow

Use `@mysten-incubation/memwal/manual` when you want full client-side control over encryption and embeddings. Recommended for Web3-native users who want to minimize trust in the relayer - it never sees your plaintext data.

- client handles embeddings and Seal encryption locally
- relayer only sees encrypted payloads and vectors

Go to: [SDK Usage](/walrus-memory/sdk/usage)

## 4. AI Middleware

Use `@mysten-incubation/memwal/ai` when you already use the AI SDK and want recall plus auto-save behavior.

Go to: [AI Integration](/walrus-memory/sdk/usage/with-memwal)

## 5. Self-hosted relayer

Use this when you need full control over the trust boundary - your infrastructure, your credentials, no third party sees your data. Self-hosting is a deployment option of the relayer described in path 2, not a different backend: all paths share the same backend and data layer.

Go to: [Self-Hosting](/walrus-memory/relayer/self-hosting)

## 6. MCP Clients

Use Walrus Memory's MCP server when you want Cursor, Claude Desktop, Claude Code, Antigravity, or another MCP-aware agent to save and recall memory during tool use.

- connect directly to the hosted relayer with Streamable HTTP at `/api/mcp`
- or run the local stdio package with `npx -y @mysten-incubation/memwal-mcp`

Go to: [MCP](/walrus-memory/mcp/overview)

If the agent already has local memory, standing context, or session history, copy those facts in first: [Import Your Existing Memory](/walrus-memory/guides/import-existing-memory).

## Managed relayer or self-hosted relayer?

The managed relayer covers WAL storage fees and SUI gas through its server wallets and configured gas sponsor. You pay no gas or WAL for relayed writes and run no infrastructure. Fee coverage might differ between the Production (Mainnet) and Staging (Testnet) endpoints. In exchange, the shared service applies usage limits and carries no service level agreement (SLA).

A self-hosted relayer moves cost and operations to you:

- **Funding:** You fund the relayer deployment, including access to a wallet funded with WAL and SUI.
- **Embeddings:** You supply your own OpenAI-compatible API and credentials.
- **Isolation:** You can deploy your own contract with a separate package ID, Seal encryption keys, and hard data isolation.
- **Availability:** You control uptime instead of relying on a shared service without an SLA.

Start with the managed relayer if you want to integrate without running infrastructure. Self-host when you need your own instance, trust boundary, or availability guarantees.

## Managed relayer usage limits

By default, the relayer applies the following limits. Requests are weighted by endpoint, so a single call can count as more than 1 request.

- **Per account:** 60 weighted requests per minute (burst) and 500 weighted requests per hour (sustained), keyed on the user's Sui address.
- **Per delegate key:** 30 weighted requests per minute for each delegate key, so a compromised key has a limited effect.
- **Storage quota:** 1 GB of Walrus blob storage per account.

On a self-hosted relayer, you set these values yourself through environment variables such as `RATE_LIMIT_REQUESTS_PER_MINUTE`, `RATE_LIMIT_REQUESTS_PER_HOUR`, `RATE_LIMIT_DELEGATE_KEY_PER_MINUTE`, and `RATE_LIMIT_STORAGE_BYTES`. See [Self-Hosting](/walrus-memory/relayer/self-hosting).

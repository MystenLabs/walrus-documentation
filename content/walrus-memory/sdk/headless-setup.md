---
title: Headless SDK Setup
description: >-
  Initialize the Walrus Memory SDK in a server or agent runtime with no interactive or browser steps. Covers credential generation, environment variable configuration, health checks at boot, and when to use the manual client.
keywords:
  - headless setup
  - server runtime
  - agent runtime
  - Walrus Memory
  - environment variables
  - Walrus Memory
goal:
  description: Initialize the Walrus Memory SDK in a headless server or agent process by loading credentials from environment variables, validating connectivity at boot, and handling credential errors gracefully.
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
  - How do I set up the Walrus Memory SDK in a server without a browser?
  - How do I initialize Walrus Memory from environment variables?
  - When should I use MemWalManual instead of the default client in a headless setup?
answer: >-
  Generate credentials once via the dashboard, then load the delegate key and account ID from environment variables at startup. Use Walrus Memory.create() with key, accountId, serverUrl, and namespace, and call health() to confirm the relayer is reachable before serving traffic. Use MemWalManual only when the runtime must hold its own keys and keep plaintext entirely client-side.
---

<AgentPrompt
  prompt="Set up the Walrus Memory SDK headlessly in this server codebase: load the delegate key, account ID, and relayer URL from the environment, create the client at startup, and add a health check that calls memwal.health() on boot."
/>

A server or agent runtime has no human to click through a wallet or paste a key at a prompt. The Walrus Memory SDK initializes entirely from configuration, so you can drop it into a backend service, a cron job, or an autonomous agent. For the full write-confirm-recall loop that builds on this setup, see [Agent Storage Loop](/walrus-memory/sdk/agent-storage-loop).

## Generate credentials once

The SDK authenticates every request with an Ed25519 delegate key tied to a `MemWalAccount` object on Sui. Generate the account ID and delegate key once through the dashboard, then store them as secrets:

- **Mainnet:** [memory.walrus.xyz](https://memory.walrus.xyz)
- **Testnet:** [dev.memwal.ai](https://dev.memwal.ai)

This is the only step that involves a browser. Your runtime never opens one.

## How do you initialize the SDK from environment variables? {#initialize-from-the-environment}

Load the credentials from environment variables and construct the client at startup. Call `health()` to confirm the relayer is reachable before your service starts serving traffic:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/headless-setup.md" target="_blank" className="code-source-link">Source: sdk/headless-setup.md</a>

```ts title="service.ts"
import { MemWal } from "@mysten-incubation/memwal";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const memwal = MemWal.create({
  key: requireEnv("MEMWAL_PRIVATE_KEY"),
  accountId: requireEnv("MEMWAL_ACCOUNT_ID"),
  // Mainnet relayer. Use https://relayer.dev.memwal.ai for Testnet.
  serverUrl: "https://relayer.memory.walrus.xyz",
  namespace: "service-memory",
});

// Confirm the relayer is reachable at boot.
await memwal.health();
```

:::note
`health()` is an unauthenticated liveness and version check. It confirms the relayer is reachable, but it does not validate your delegate key or account ID. A bad key or account ID surfaces on the first authenticated call, such as `remember` or `recall`. If you want to validate credentials at boot, make a cheap authenticated call, for example a `recall` with a trivial query, and handle its error.
:::

The `MemWal.create` config takes 4 fields:

| **Property** | **Type** | **Required** | **Description** |
| --- | --- | --- | --- |
| `key` | `string` | Yes | Ed25519 delegate private key in hex |
| `accountId` | `string` | Yes | `MemWalAccount` object ID on Sui |
| `serverUrl` | `string` | No | Relayer URL for your network. Defaults to the Mainnet relayer, so always set it when you target Testnet |
| `namespace` | `string` | No | Default namespace, falls back to `"default"` |

:::note
The SDK reads the delegate key from the `key` config field, not from any specific environment variable. The examples in these docs use both `MEMWAL_PRIVATE_KEY` and `MEMWAL_KEY` as the variable name for that value. The examples on this page use `MEMWAL_PRIVATE_KEY`. Pick one name and use it consistently across your project.
:::

:::warning
Recall is scoped per **account plus namespace**. Never hardcode an account ID copied from docs or another project, and never share one delegate key across tenants that should not read each other's memories. Load every credential from the environment.
:::

## When should you use the manual client? {#when-to-use-the-manual-client}

The default `MemWal` client lets the relayer handle embedding and Seal encryption on your behalf, which is the right choice for most runtimes. Use `MemWalManual` only when the runtime must hold its own keys and keep plaintext entirely client-side. With the manual client, the runtime embeds and Seal-encrypts locally, then the relayer uploads the resulting ciphertext to Walrus and stores the vector row, so the relayer never sees plaintext. It requires a few more fields, including a Sui key. The delegate key authenticates every request to the relayer. The Sui key signs the Seal session that decrypts your memories when you recall them:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/headless-setup.md" target="_blank" className="code-source-link">Source: sdk/headless-setup.md</a>

```ts
import { MemWalManual } from "@mysten-incubation/memwal/manual";

const manual = MemWalManual.create({
  key: requireEnv("MEMWAL_PRIVATE_KEY"),
  accountId: requireEnv("MEMWAL_ACCOUNT_ID"),
  packageId: requireEnv("MEMWAL_PACKAGE_ID"),
  serverUrl: "https://relayer.memory.walrus.xyz",
  // The Sui key signs the Seal session key used for decryption; Seal
  // encryption needs no key. The relayer still handles the Walrus upload,
  // registration, search, and restore.
  suiPrivateKey: requireEnv("SUI_PRIVATE_KEY"),
  embeddingApiKey: requireEnv("OPENAI_API_KEY"),
  suiNetwork: "mainnet",
  namespace: "service-memory",
});
```

For the complete client-managed flow, see [MemWalManual](/walrus-memory/sdk/usage/memwal-manual).

## References

- [Agent Storage Loop](/walrus-memory/sdk/agent-storage-loop)
- [Walrus Memory client](/walrus-memory/sdk/usage/memwal)
- [Public relayer](/walrus-memory/relayer/public-relayer)
- [Environment Variables](/walrus-memory/reference/environment-variables)
- [API Reference](/walrus-memory/sdk/api-reference)

## What happens if you omit `serverUrl`? {#default-relayer-url}

If you omit `serverUrl`, the client connects to `https://relayer.memory.walrus.xyz`, the Mainnet relayer. A Testnet service that leaves `serverUrl` unset sends its requests to Mainnet, so always set `serverUrl` when you target Testnet.

## Which delegate key formats does the SDK accept? {#delegate-key-formats}

The `key` field accepts the delegate private key in any of these forms:

- A hex string, with or without a `0x` prefix
- A `suiprivkey1...` string
- A `Uint8Array`

The dashboard gives you the delegate private key as hex: a 64-character string that encodes the 32-byte Ed25519 seed. Store that value in your environment variable unchanged.

## Manual client import and dependencies

The `@mysten-incubation/memwal/manual` subpath is the manual-mode entry point of the SDK package, and it exports `MemWalManual`. This entry point requires the `@mysten/seal` and `@mysten/sui` packages, so install them alongside `@mysten-incubation/memwal` in a runtime that uses the manual client. Walrus downloads use HTTP, so you do not need `@mysten/walrus`.

## What happens when your credentials are invalid?

When the relayer rejects your credentials, every authenticated call such as `recall` or `remember` returns `AUTH_REJECTED` with HTTP status 401. `health()` still succeeds in this case because the health endpoint needs no authentication.

The relayer returns the same 401 for every credential cause, so treat it as a credential problem rather than a reachability problem. Common causes include:

- The delegate key is not registered onchain yet, or is revoked
- The account ID does not own the delegate key, or is a Sui wallet address
- The client points at a different network than the one where the account lives
- The system clock is outside the 5-minute signing window

For checks and fixes for each cause, see the troubleshooting overview.

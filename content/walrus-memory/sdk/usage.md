---
title: "Usage"
description: >-
  Detailed usage guide for all three Walrus Memory clients: Walrus Memory, MemWalManual, and withMemWal. Covers namespace rules and when to use each entry point.
keywords:
  - Walrus Memory
  - Walrus Memory
  - usage
  - namespace
  - MemWalManual
  - withMemWal
goal:
  description: Select the right Walrus Memory client (Walrus Memory, MemWalManual, or withMemWal) for your use case, configure a namespace that scopes memory correctly, and avoid common setup mistakes.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 100
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - When should I use Walrus Memory vs MemWalManual vs withMemWal?
  - How do namespaces work in Walrus Memory?
  - What are the namespace rules for the Walrus Memory SDK?
answer: >-
  Walrus Memory exposes three entry points: Walrus Memory (recommended default with relayer-handled operations), MemWalManual (client-managed embeddings and SEAL), and withMemWal (Vercel AI SDK middleware). Namespaces can be set per client or per call, and fall back to "default" if omitted.
---

Walrus Memory exposes 3 entry points.

The main difference between `MemWal` and `MemWalManual` is what the relayer does for you. With `MemWal`, the relayer handles embeddings, Seal encryption, and storage. With `MemWalManual`, your runtime handles embeddings and Seal encryption locally, and the relayer uploads the resulting ciphertext to Walrus, stores the vector row, and runs the vector search on recall.

Compare the 3 entry points:

| Entry point | Import | When to use |
| --- | --- | --- |
| `MemWal` | `@mysten-incubation/memwal` | **Recommended default**, relayer handles embeddings, Seal, and storage |
| `MemWalManual` | `@mysten-incubation/memwal/manual` | You need client-managed embeddings and local Seal operations |
| `withMemWal` | `@mysten-incubation/memwal/ai` | You already use the Vercel AI SDK and want memory as middleware |

## Namespace rules

- Set a default namespace in `create(...)` when one app or agent uses one boundary (for example `todo`, `personal`, or `project-x`); this client config value is what every call that omits `namespace` falls back to
- Pass `namespace` per call when one client needs multiple boundaries; a per-call namespace takes precedence over the client config value
- If omitted, namespace falls back to client config, then to `"default"`

Good namespace examples: `todo`, `personal`, `password`, `project-x`. Avoid keeping everything in `"default"` after early testing.

## What is Seal in Walrus Memory?

All blobs on Walrus are public, so Walrus Memory encrypts private memory with Seal before it reaches Walrus. For what Seal is, see [What is Seal encryption?](/walrus-memory/fundamentals/concepts/memory-space#what-is-seal-encryption). Where the encryption runs depends on the client:

- **Relayer-managed (`MemWal`):** The relayer encrypts every item with Seal. You do not manage keys.
- **Client-managed (`MemWalManual`):** Your runtime embeds and Seal-encrypts locally. A Sui key authorizes Seal encryption and decryption. The relayer uploads the resulting ciphertext to Walrus and stores the vector row, so it never sees plaintext.

## Initialize the clients

Create the client-managed client with `MemWalManual.create`. Pass the delegate key, relayer URL, a Sui signer (`suiPrivateKey` or `walletSigner`), an embedding API key, and the onchain IDs:

```ts
const manual = MemWalManual.create({
  key: "<your-ed25519-private-key>",
  serverUrl: "https://your-relayer-url.com",
  suiPrivateKey: "<your-sui-private-key>",    // OR walletSigner
  embeddingApiKey: "<your-openai-api-key>",
  packageId: "<memwal-package-id>",
  registryId: "<account-registry-id>",
  accountId: "<memwal-account-id>",
  namespace: "chatbot-prod",
});
```

`withMemWal` wraps an existing AI SDK model. Pass the model as the first argument and an options object with `key`, your Ed25519 delegate private key, and `accountId`, your Walrus Memory account object ID. Use the returned model with AI SDK functions such as `generateText`.

## Use `withMemWal` as AI SDK middleware

At runtime, `withMemWal` searches your memories before each generation, injects the relevant ones as context, and can save new facts after the generation. The rest of your AI SDK code stays the same.

```ts
const model = withMemWal(openai("gpt-4o"), {
  key: "<your-ed25519-private-key>",
  accountId: "<your-memwal-account-id>",
  serverUrl: "https://your-relayer-url.com",
  namespace: "chatbot-prod",
  maxMemories: 5,
  autoSave: true,
});
```

The options object accepts all `MemWalConfig` fields plus these optional fields:

- `maxMemories`: Default `5`.
- `autoSave`: Default `true`.
- `minRelevance`: Default `0.3`.
- `debug`: Default `false`.

## Initialize `withMemWal`

Pass the base AI SDK model as the first argument and the options object as the second:

```ts
const model = withMemWal(baseModel, {
  key,
  accountId,
  serverUrl,
  maxMemories: 5,
  autoSave: true,
});
```

Only `key` and `accountId` are required. `serverUrl` defaults to `https://relayer.memory.walrus.xyz`, `maxMemories` defaults to `5`, and `autoSave` defaults to `true`.

## Signer validation in `MemWalManual.create`

`MemWalManual.create` checks the signer fields when it builds the client. If you pass both `suiPrivateKey` and `walletSigner`, it throws `MemWalManual: provide suiPrivateKey OR walletSigner, not both`. If you pass neither, it throws `MemWalManual: provide either suiPrivateKey or walletSigner`.

## Initialize `withMemWal`

Pass the base AI SDK model as the first argument and the options object as the second:

```ts
const model = withMemWal(baseModel, {
  key,
  accountId,
  serverUrl,
  maxMemories: 5,
  autoSave: true,
});
```

Only `key` and `accountId` are required. `serverUrl` defaults to `https://relayer.memory.walrus.xyz`, `maxMemories` defaults to `5`, and `autoSave` defaults to `true`.

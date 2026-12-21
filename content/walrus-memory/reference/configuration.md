---
title: "Configuration"
description: >-
  Reference for all Walrus Memory SDK configuration shapes including MemWalConfig,
  MemWalManualConfig, and WithMemWalOptions, with field descriptions and behavioral rules.
keywords:
  - Walrus Memory
  - Walrus Memory
  - configuration
  - SDK
  - MemWalConfig
  - WithMemWalOptions
goal:
  description: Find the correct configuration object shape for your Walrus Memory integration path, understand each required and optional field, and apply the right defaults for your environment.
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
  - "What configuration options does the Walrus Memory SDK support?"
  - "What is the difference between MemWalConfig and MemWalManualConfig?"
  - "How do I configure withMemWal options for AI middleware?"
answer: >-
  The Walrus Memory SDK uses three configuration shapes: MemWalConfig for the standard
  relayer-backed client, MemWalManualConfig for direct Sui signing and encryption, and
  WithMemWalOptions for AI middleware. Each shape requires a delegate key and account ID,
  with optional fields for server URL, namespace, SEAL, and Walrus settings.
---

The Walrus Memory SDK uses three configuration shapes: `MemWalConfig` for the standard relayer-backed client, `MemWalManualConfig` for direct Sui signing and encryption, and `WithMemWalOptions` for AI middleware. Pick the shape that matches your integration path.

## `MemWalConfig`

Used by:

- `MemWal.create(config)`
- `withMemWal(model, options)`: `options` is a `WithMemWalOptions` object, which includes all `MemWalConfig` fields alongside the middleware-only fields

| Field | Required | Notes |
| --- | --- | --- |
| `key` | yes | Delegate private key: hex (optionally `0x`-prefixed), `suiprivkey1...`, or `Uint8Array` |
| `accountId` | yes | MemWalAccount object ID on Sui |
| `serverUrl` | no | Relayer URL. Default: `https://relayer.memory.walrus.xyz` |
| `namespace` | no | Default memory boundary. Default: `"default"` |
| `requestTimeoutMs` | no | Deadline for one relayer request. Default: `30000`. A non-positive or non-finite value falls back to `30000`. `restore` and `analyze` use their own 60s deadlines. `recall` uses `recallTimeoutMs` |
| `recallTimeoutMs` | no | Abort budget for the `/api/recall` request itself. Default: `15000`. `0` disables the deadline |
| `preflightTimeoutMs` | no | Per-round-trip budget for the unauthenticated preflights (`GET /version`, `/health`, `/config`). Default: `5000` |

`RecallOptions.timeoutMs` overrides `recallTimeoutMs` for a single `recall()` call. The recall clock starts after the preflights resolve, so a slow `/health` is never charged against it.

## `MemWalManualConfig`

Used by:

- `MemWalManual.create(config)`

Core fields:

| Field | Required | Notes |
| --- | --- | --- |
| `key` | yes | Delegate private key: hex (optionally `0x`-prefixed), `suiprivkey1...`, or `Uint8Array` |
| `serverUrl` | no | Relayer URL |
| `embeddingApiKey` | yes | OpenAI/OpenRouter-compatible embedding key |
| `embeddingApiBase` | no | Default: `https://api.openai.com/v1` |
| `embeddingModel` | no | Default: `text-embedding-3-small` |
| `packageId` | yes | Walrus Memory package ID on Sui |
| `registryId` | yes | `AccountRegistry` shared object ID on Sui |
| `accountId` | yes | `MemWalAccount` object ID |
| `namespace` | no | Default namespace. Default: `"default"` |
| `preflightTimeoutMs` | no | Per-round-trip budget for the compatibility preflight. Default: `5000` |

Sui signer fields:

| Field | Required | Notes |
| --- | --- | --- |
| `suiPrivateKey` | one of two | Use for local signing |
| `walletSigner` | one of two | Use a connected browser wallet instead |
| `suiClient` | no | Optional pre-configured Sui client |

Walrus and network fields:

| Field | Required | Notes |
| --- | --- | --- |
| `suiNetwork` | no | `testnet` or `mainnet`. Default: `mainnet` |
| `sealServerConfigs` | no | Full Seal configs for independent or committee servers. Committee entries require `aggregatorUrl`. See [How do independent and committee Seal servers differ?](#independent-and-committee-seal-servers) |
| `sealKeyServers` | no | Legacy override for independent Seal key server object IDs. See [How do independent and committee Seal servers differ?](#independent-and-committee-seal-servers) |
| `sealThreshold` | no | Default: `2`, capped to total configured server weight |
| `walrusEpochs` | no | Default: `50` |
| `walrusAggregatorUrl` | no | Walrus download endpoint. Defaults follow `suiNetwork` |
| `walrusPublisherUrl` | no | Walrus upload endpoint. Defaults follow `suiNetwork` |

## `WithMemWalOptions`

`withMemWal(model, options)` accepts all `MemWalConfig` fields plus:

| Field | Required | Notes |
| --- | --- | --- |
| `maxMemories` | no | Default: `5` |
| `autoSave` | no | Default: `true` |
| `minRelevance` | no | Default: `0.3` |
| `debug` | no | Default: `false` |

## Rules that matter

- `namespace` defaults to `"default"` when omitted.
- A blown deadline throws a `TimeoutError` whose `phase` names the round-trip that stalled; `isTimeoutError()` distinguishes it from a transport failure.
- `MemWal` is the default relayer-handled path.
- `MemWalManual` is the manual client path, but it still uses the relayer for registration, search, and restore.
- `withMemWal` builds on top of `MemWal`, so it uses the same relayer-backed config shape.
- `MemWalManual` now defaults to `mainnet` network settings unless you pass `suiNetwork: "testnet"`.
- `sealServerConfigs` takes priority over `sealKeyServers`; `sealKeyServers` remains supported for legacy independent key server lists.
- Relayer/sidecar Seal defaults use Mysten's initial committee aggregator on `testnet`. `mainnet` keeps the legacy independent key server pair until an official Mainnet committee aggregator is available.
- Because `MemWalManual` defaults to `mainnet`, it keeps the legacy independent Seal key server pair by default for compatibility. Pass `sealServerConfigs` to use a committee aggregator manually.
- Use `sealServerConfigs` to override the built-in default with another committee by providing `objectId`, `weight`, and `aggregatorUrl`.

## How do you configure a self-hosted relayer? {#relayer-configuration}

The fields above configure the client SDKs. If you run your own relayer, its behavior is configured through environment variables rather than these config objects. One option to be aware of is `SUI_GRPC_URL`, the Sui gRPC fullnode URL the relayer uses for its Sui calls, including the write path (Walrus register and certify, Seal, and Enoki build) and the blob query and restore path. A self-hosted relayer requires it: release builds exit at startup when it is unset.

For the full list of relayer settings, see the [Environment Variables](/walrus-memory/reference/environment-variables) reference and the [Self-Hosting](/walrus-memory/relayer/self-hosting) guide.

## How do independent and committee Seal servers differ? {#independent-and-committee-seal-servers}

An independent Seal key server is one onchain key server object. You list several of them, and `sealThreshold` sets how many shares encryption and decryption need. The legacy independent pair keeps a threshold of 2.

A committee runs several members behind an aggregator. Mysten's Testnet committee is 3-of-5 internally, but Seal exposes it as one logical server config. The aggregator enforces the internal threshold, so leave the threshold unset or set it to `1`. Committee entries require `aggregatorUrl`.

A committee uses a different key server object from the independent servers. Keep an existing deployment on its current servers until you migrate or re-encrypt older data.

## Sui signer rules for `MemWalManual`

Provide exactly one of `suiPrivateKey` or `walletSigner`. Neither field takes precedence over the other. When you pass both, creating the `MemWalManual` client throws `MemWalManual: provide suiPrivateKey OR walletSigner, not both`. When you pass neither, it throws `MemWalManual: provide either suiPrivateKey or walletSigner`.

## What do the middleware-only fields control?

Before each LLM call, the middleware uses the last user message as a search query, recalls relevant memories, and injects them into the prompt. After each call, it can analyze the last user message and save important facts in the background without blocking the response. The middleware-only fields control these steps:

- `maxMemories`: The maximum number of memories the middleware injects per request.
- `minRelevance`: The minimum similarity score, from 0 to 1, that a recalled memory needs for the middleware to include it.
- `autoSave`: Whether the middleware analyzes the last user message after generation and saves the facts it extracts.
- `debug`: Whether the middleware writes debug logs to `console.warn` with a `[Walrus Memory]` prefix.

## What fields does a `SealServerConfig` entry accept?

Each entry in `sealServerConfigs` is a `SealServerConfig` object:

```ts
export interface SealServerConfig {
    /** On-chain SEAL key server or committee object ID */
    objectId: string;
    /** Server weight for threshold encryption. Defaults to 1. */
    weight?: number;
    /** Committee aggregator URL. Required for committee mode servers. */
    aggregatorUrl?: string;
    /** Optional API key header name for permissioned key servers */
    apiKeyName?: string;
    /** Optional API key value for permissioned key servers */
    apiKey?: string;
}
```

`MemWalManual` validates each entry when you create the client:

- `objectId` must be non-empty.
- `weight` must be a positive integer.
- `apiKeyName` and `apiKey` must appear together, or not at all.

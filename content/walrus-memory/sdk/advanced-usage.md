---
title: "Advanced Usage"
description: >-
  Advanced Walrus Memory SDK usage patterns including manual registration with pre-computed vectors, fact extraction with analyze(), and AI SDK middleware integration.
keywords:
  - Walrus Memory
  - advanced usage
  - manual registration
  - analyze
  - AI middleware
  - rememberManual
  - recallManual
  - withMemWal
goal:
  description: Call rememberManual() to store already-encrypted data with a precomputed vector, use analyze() to extract and store structured facts from long content, and wire up withMemWal middleware for automatic recall in AI generation pipelines.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 50
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - How do I use manual registration with pre-computed vectors in Walrus Memory?
  - How does analyze() extract facts in Walrus Memory?
  - When should I use advanced Walrus Memory features?
answer: >-
  Advanced Walrus Memory features include manual registration (rememberManual/recallManual) for pre-computed vectors and encrypted payloads, analyze() for LLM-based fact extraction from longer text, and withMemWal AI middleware for automatic recall before generation and auto-save after generation.
---

Advanced Walrus Memory features include manual registration (`rememberManual()` and `recallManual()`) for precomputed vectors and encrypted payloads, `analyze()` for LLM-based fact extraction from longer text, and the `withMemWal` AI middleware for automatic recall before generation and auto-save after generation (on by default; set `autoSave: false` to turn it off). The relayer uploads your encrypted payloads to Walrus and extracts structured facts for `analyze()`.

## When to use advanced features

- you already have a vector or encrypted payload
- you want fact extraction with `analyze()`
- you want memory inside an AI SDK pipeline

## How to use manual registration and recall

Use:

- `rememberManual({ encryptedData, vector, namespace? })` when you already have encrypted payload plus vector; the result contains `id`, `blob_id`, `owner`, and `namespace`
- `recallManual()` when you already have a query vector

## How does `analyze()` extract facts?

Use `analyze()` for LLM-based fact extraction when you want the relayer, which also uploads your encrypted payloads to Walrus, to extract structured facts from longer text and store those facts as
memories.

## How to use the `withMemWal` middleware

Wire up the `withMemWal` middleware for automatic recall in AI generation pipelines when you want:

- recall before generation
- auto-save after generation (on by default; set `autoSave: false` to turn it off)

## Read next

- [SDK Usage](/walrus-memory/sdk/usage)
- [AI Integration](/walrus-memory/sdk/ai-integration)

## What parameters do the manual methods take?

Both manual methods take an options object:

- `rememberManual({ encryptedData, vector, namespace? })`: `encryptedData` is a base64-encoded string of Seal-encrypted bytes that the relayer uploads to Walrus. `vector` is your precomputed embedding (`number[]`). `namespace` defaults to the config namespace or `default`. The result contains `id`, `blob_id`, `owner`, and `namespace`.
- `recallManual({ vector, limit?, namespace? })`: `vector` is your precomputed query embedding (`number[]`). `limit` must be a positive integer (default 10, relayer caps at 100). You can also pass optional `scoringWeights`. Each hit contains only `blob_id` and `distance`, with no decrypted text.

Both methods reject an empty or non-finite `vector` before signing. `rememberManual` rejects a missing or blank `encryptedData` string with `TypeError`.

## Tune manual recall order with `scoringWeights`

`scoringWeights` holds optional composite-scoring weights that the relayer applies to the hits before it returns them. The relayer request body names the weights `semantic`, `recency`, `recency_half_life_days`, and `importance`. Omit `scoringWeights` to keep the plain cosine-distance order. The default weights (`recency=0`) leave the input order unchanged.

The SDK rejects a non-finite weight (`NaN` or `Infinity`) before signing, with the error `scoringWeights.<name> must be a finite number`.

## Configure the `withMemWal` middleware

Call `withMemWal(model, options)` with any AI SDK model. The `options` object accepts all `MemWalConfig` fields plus these optional fields:

- `maxMemories`: default `5`
- `autoSave`: default `true`
- `minRelevance`: default `0.3`
- `debug`: default `false`

The following call wraps an OpenAI model with a namespace, a memory cap, and auto-save:

```ts
const model = withMemWal(openai("gpt-4o"), {
  key: process.env.MEMWAL_PRIVATE_KEY!,
  accountId: process.env.MEMWAL_ACCOUNT_ID!,
  serverUrl: process.env.MEMWAL_SERVER_URL,
  namespace: "chatbot-prod",
  maxMemories: 5,
  autoSave: true,
});
```

## Example apps

The repository includes ready-to-run apps in `apps/` that show these integration patterns:

- **Chatbot:** [An AI chat app](/walrus-memory/examples/chatbot) wraps its model with `withMemWal`, so recall runs before each generation and new context saves automatically.
- **Noter:** [A note-taking app](/walrus-memory/examples/noter) with zkLogin sign-in turns note content into structured, searchable facts through `analyze`.

## Ranking manual recall with `scoringWeights`

`scoringWeights` changes the order of the hits that `recallManual()` returns. The relayer passes the hits through the same composite ranker that it uses for other recall paths. That ranker scores each hit on semantic distance, recency, and importance, and then returns the same hits in the new order. Recency decays over a half-life: a memory exactly one half-life old contributes half of the recency weight. A hit without a write time gets no recency contribution. With default weights, the ranker short-circuits and hits keep their cosine order. The SDK rejects weights that are not finite numbers before it signs the request.

## `withMemWal` options

`withMemWal(model, options)` takes the model to wrap and an options object. The options object accepts every `MemWalConfig` field (for example `key`, `accountId`, `serverUrl`, and `namespace`) plus these optional fields:

- `maxMemories`: maximum memories to recall before generation. Default: `5`.
- `autoSave`: save new context after generation. Default: `true`.
- `minRelevance`: relevance threshold for recalled memories. Default: `0.3`.
- `debug`: log middleware activity. Default: `false`.

## How scoring weights affect manual recall

`scoringWeights` changes the order of `recallManual()` hits, not their shape. The relayer ranks the search hits with the same composite ranker that `recall()` uses, then returns the original hits in the new order. It does not fetch from Walrus or decrypt with Seal. Each hit still contains only `blob_id` and `distance`. At default weights, the relayer returns hits in cosine-distance order.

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

Advanced Walrus Memory features include manual registration (`rememberManual()` and `recallManual()`) for precomputed vectors and encrypted payloads, where each `recallManual()` hit contains only `blob_id` and `distance`, with no decrypted text, `analyze()` for LLM-based fact extraction from longer text, and the `withMemWal` AI middleware for automatic recall before generation and auto-save after generation (on by default; set `autoSave: false` to turn it off). The relayer uploads your encrypted payloads to Walrus and extracts structured facts for `analyze()`.

## When to use advanced features

- you already have a vector or encrypted payload
- you want LLM-based fact extraction from longer text with `analyze()`, which has the relayer extract structured facts and store them as memories
- you want memory inside an AI SDK pipeline

## How to use manual registration and recall

Use:

- `rememberManual({ encryptedData, vector, namespace? })` when you already have encrypted payload plus vector; the result contains `id`, `blob_id`, `owner`, and `namespace`
- `recallManual({ vector, limit?, namespace? })` when you already have a query vector; each hit contains only `blob_id` and `distance`, with no decrypted text

## How does `analyze()` extract facts?

Use `analyze()` for LLM-based fact extraction when you want the relayer, which also uploads your encrypted payloads to Walrus, to extract structured facts from longer text and store those facts as
memories.

## How to use the `withMemWal` middleware

Wire up the `withMemWal` middleware for automatic recall in AI generation pipelines when you want:

- recall before generation
- auto-save after generation (on by default; set `autoSave: false` to turn it off)

The following call wraps an OpenAI model with a namespace, a memory cap, and auto-save. For every option and its default, see [AI Integration](/walrus-memory/sdk/ai-integration).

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

## What parameters do the manual methods take?

Both manual methods take an options object:

- `rememberManual({ encryptedData, vector, namespace? })`: `encryptedData` is a base64-encoded string of Seal-encrypted bytes that the relayer uploads to Walrus. `vector` is your precomputed embedding (`number[]`). `namespace` defaults to the config namespace or `default`. The result contains `id`, `blob_id`, `owner`, and `namespace`.
- `recallManual({ vector, limit?, namespace? })`: `vector` is your precomputed query embedding (`number[]`). `limit` must be a positive integer (default 10, relayer caps at 100). You can also pass optional `scoringWeights`. Each hit contains only `blob_id` and `distance`, with no decrypted text.

Both methods reject an empty or non-finite `vector` before signing. `rememberManual` rejects a missing or blank `encryptedData` string with `TypeError`.

## How scoring weights affect manual recall

`scoringWeights` changes the order of `recallManual()` hits, not their shape. The relayer ranks the search hits with the same composite ranker that `recall()` uses, then returns the original hits in the new order. It does not fetch from Walrus or decrypt with Seal. Each hit still contains only `blob_id` and `distance`. At default weights, the relayer returns hits in cosine-distance order.

In the SDK, `scoringWeights` takes `semantic`, `recency`, `recencyHalfLifeDays`, and `importance`. The SDK sends them to the relayer as `semantic`, `recency`, `recency_half_life_days`, and `importance`. It rejects a non-finite weight (`NaN` or `Infinity`) before signing, with the error `scoringWeights.<name> must be a finite number`.

## Example apps

The repository includes ready-to-run apps in `apps/` that show these integration patterns:

- **Chatbot:** [An AI chat app](/walrus-memory/examples/chatbot) wraps its model with `withMemWal`, so recall runs before each generation and new context saves automatically.
- **Noter:** [A note-taking app](/walrus-memory/examples/noter) with zkLogin sign-in turns note content into structured, searchable facts through `analyze`.

## Read next

- [SDK Usage](/walrus-memory/sdk/usage)
- [AI Integration](/walrus-memory/sdk/ai-integration)

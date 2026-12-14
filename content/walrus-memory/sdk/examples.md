---
title: "Examples"
description: >-
  Practical Walrus Memory SDK examples covering basic store and recall, manual registration with pre-computed vectors, fact extraction with analyze(), AI middleware, and a research app pattern for structured memory.
keywords:
  - Walrus Memory
  - Walrus Memory
  - examples
  - store and recall
  - analyze
  - AI middleware
  - rememberManual
  - recallManual
  - research app pattern
  - embed
goal:
  description: Run working SDK examples for storing, recalling, analyzing, and using AI middleware, and adapt them as starting points for your own integration.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 200
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - How do I store and recall a memory with the Walrus Memory SDK?
  - How do I extract facts from text with Walrus Memory?
  - What does a basic Walrus Memory example look like?
answer: >-
  The basic example creates a Walrus Memory client, stores a memory with remember(), waits for completion with waitForRememberJob(), and recalls it with recall(). Advanced examples cover manual registration for pre-computed vectors, fact extraction with analyze() for longer text, and AI middleware with withMemWal for automatic recall and save in AI pipelines.
---

With the Walrus Memory SDK, you store a memory with `remember()`, wait for completion with `waitForRememberJob()`, and recall it with `recall()`. Advanced patterns cover manual registration with pre-computed vectors, fact extraction with `analyze()`, AI middleware with `withMemWal`, and structured memory for research apps.

## Store and recall a memory

The shortest working Walrus Memory example using the default relayer-backed SDK.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/examples.md" target="_blank" className="code-source-link">Source: sdk/examples.md</a>

```ts
import { MemWal } from "@mysten-incubation/memwal";

const memwal = MemWal.create({
  key: process.env.MEMWAL_PRIVATE_KEY!,
  accountId: process.env.MEMWAL_ACCOUNT_ID!,
  serverUrl: process.env.MEMWAL_SERVER_URL,
  namespace: "demo",
});

await memwal.health();

const accepted = await memwal.remember(
  "User prefers dark mode and works in TypeScript."
);
const stored = await memwal.waitForRememberJob(accepted.job_id);

const recalled = await memwal.recall({
  query: "What do we know about this user?",
  limit: 5,
});

console.log(stored.blob_id);
console.log(recalled.results);
```

What you should see:

- `health()` succeeds
- `remember()` returns a `job_id` immediately
- `waitForRememberJob()` returns a `blob_id`
- `recall()` returns plaintext results for the same namespace


### Manual registration

Use `rememberManual()` when you already have an encrypted payload plus vector, and `recallManual()`
when you already have a query vector. For all options and return values, see [Manual remember and recall parameters](#manual-remember-and-recall-parameters).

### Extract facts from text

Use `analyze()` when you want the relayer to extract facts from longer text and store them as
memories.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/examples.md" target="_blank" className="code-source-link">Source: sdk/examples.md</a>

```ts
const analyzed = await memwal.analyze(
  "I live in Hanoi, prefer dark mode, and usually work late at night."
);
console.log(analyzed.facts, analyzed.job_ids);
```

### AI middleware

Use `withMemWal` when you want recall before generation and optional auto-save after generation.
See [AI Integration](/walrus-memory/sdk/ai-integration) for the full setup.

## Research app pattern

Use this when you want to store structured research findings and recall them in later sessions.

1. Submit a structured summary with `remember()` and wait for completion when immediate recall is needed
2. Generate targeted queries later
3. Use `recall()` with a `query` and `limit`, as in the basic example, to pull plaintext results for the same namespace back into context

Structured summaries usually recall better than raw transcripts because they keep the signal high.

## Manual remember and recall parameters

`rememberManual({ encryptedData, vector, namespace? })` accepts these options:

- `encryptedData`: Base64-encoded Seal-encrypted bytes. The relayer uploads them to Walrus.
- `vector`: The embedding vector you already generated, as `number[]`.
- `namespace`: Optional. Defaults to the config namespace or `default`.

It returns `id`, `blob_id`, `owner`, and `namespace`.

`recallManual({ vector, limit?, namespace? })` accepts a pre-computed query embedding vector, an optional `limit` (default 10, must be a positive integer), and an optional `namespace`. It returns hits that contain only `blob_id` and a numeric `distance`, with no decrypted text, so you fetch and decrypt the blobs yourself.

To generate an embedding vector without storing anything, call `embed(text)`.

## What recall() returns

Unlike `recallManual()`, `recall()` does the decryption for you. The relayer verifies the request, embeds the query, searches, downloads from Walrus, decrypts, and returns plaintext. Each item in `results` carries the decrypted `text` and its numeric `distance`, which you can format with `.toFixed()`, so you don't need to fetch or decrypt blobs yourself:

```ts
for (const memory of recalled.results) {
  console.log(memory.distance.toFixed(3), memory.text);
}
```

## Handle remember job failures and timeouts

`waitForRememberJob()` polls immediately, then backs off with jitter around 1.5 s, growing toward 5 s, within a default budget of 60 s. It never resolves with an error field:

- A job that reaches the terminal `failed` state throws.
- When the budget runs out, it throws `MemWalRememberJobTimeoutError`, which carries `jobId`, `timeoutMs`, `lastStatus`, and `serverError`.

A wait timeout does not cancel the write or prove it failed. Keep the job ID and call `waitForRememberJob()` on it again rather than submitting the text under a new idempotency key, which stores it twice.

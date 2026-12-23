---
title: "withMemWal"
description: >-
  Drop-in memory middleware for Vercel AI SDK apps. Automatically recalls relevant memories before generation and optionally saves new facts after generation.
keywords:
  - withMemWal
  - Vercel AI SDK
  - middleware
  - memory recall
  - auto-save
  - Walrus Memory
goal:
  description: Wrap a Vercel AI SDK generateText or streamText call with withMemWal, set maxMemories, minRelevance, and autoSave options to control recall and saving behavior, and understand when to use direct SDK methods instead for precise filtering control.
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
  - How do I add memory to a Vercel AI SDK app?
  - What does the withMemWal middleware do?
  - When should I use withMemWal vs direct SDK calls?
answer: >-
  withMemWal is drop-in memory middleware for Vercel AI SDK apps. Before generation it recalls relevant memories and injects them into the prompt. After generation it optionally runs analyze() to extract and save new facts. Use direct SDK calls instead when you need precise control over when memory is stored or how recall results are used.
---

`withMemWal` is drop-in memory middleware for Vercel AI SDK apps. It recalls relevant memories before generation and optionally saves new facts after generation.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/usage/with-memwal.md" target="_blank" className="code-source-link">Source: sdk/usage/with-memwal.md</a>

```ts
import { generateText } from "ai";
import { withMemWal } from "@mysten-incubation/memwal/ai";
import { openai } from "@ai-sdk/openai";

const model = withMemWal(openai("gpt-4o"), {
  key: "<your-ed25519-private-key>",
  accountId: "<your-memwal-account-id>",
  serverUrl: "https://your-relayer-url.com",
  namespace: "chatbot-prod",
  maxMemories: 5,
  autoSave: true,
});

const result = await generateText({
  model,
  messages: [{ role: "user", content: "What do you know about me?" }],
});
```

The example sets `autoSave: true` explicitly, but `autoSave` is optional and defaults to `true`.

## What it does

Before generation:

- Reads the last user message
- Runs `recall()` against Walrus Memory
- Filters by relevance, returning at most the `maxMemories` set in the options (`maxMemories: 5` in the example above)
- Injects memory context into the prompt

After generation:

- Optionally runs `analyze()` on the user message
- Saves extracted facts asynchronously

Set a namespace explicitly for each product surface that uses the middleware. Otherwise recalled
and auto-saved memories fall back to `"default"`.

## When to use direct SDK calls instead

Use direct SDK methods when your app needs precise control over:

- When memory is stored
- Which text is analyzed
- How recall results are displayed or filtered

To call `recall()` and `analyze()` yourself, see [Direct SDK methods](#direct-sdk-methods) and [Advanced Usage](/walrus-memory/sdk/advanced-usage).

## When does auto-save run?

When `autoSave` is `true`, the middleware saves only on the first step of a user turn, when the prompt ends with a user message. It skips intermediate tool steps where the last message comes from a tool or the assistant. On a qualifying step, the middleware takes the last user message and passes it to `analyze()`. Since SDK 0.1.12, the middleware bounds long messages: it sends `analyze()` at most 65,536 UTF-8 bytes and the recall query at most 16,384 UTF-8 bytes, keeping both the start and the end of the message for recall. The model still receives the full user turn. The relayer runs LLM-based fact extraction on that message and stores the extracted facts. The save runs fire-and-forget, so it does not delay the generated response. `recall()` only reads memories before generation. `analyze()` is the write path that runs after generation.

## How do you filter recalled memories?

Beyond the `MemWalConfig` fields, `withMemWal` accepts `maxMemories`, `autoSave`, `minRelevance`, and `debug`. It has no callback-based recall or save filter.

- `minRelevance`: minimum similarity score (0 to 1) that a recalled memory needs to reach the prompt. The default is `0.3`. A value of `0` turns off the relevance filter.
- `autoSave`: turns saving after generation on or off. The default is `true`.

To choose exactly which text the app stores or how it filters recall results, call the SDK methods directly instead of relying on the middleware.

## Debug logging

When `debug` is `true`, the middleware logs through `console.warn` with a `[Walrus Memory]` prefix: the number of relevant memories when a recall finds any, and each failed auto-save. The default is `false`. Recall failures are logged whether or not `debug` is on.

## Direct SDK methods

The middleware builds on 2 SDK methods that you can call yourself: `recall()` to fetch memories before generation, and `analyze()` to extract and save facts from text you choose. For the manual methods and `analyze()`, see [Advanced Usage](/walrus-memory/sdk/advanced-usage).

## `MemWalConfig` fields accepted by `withMemWal`

`withMemWal` passes these `MemWalConfig` fields to the underlying client:

- `key` (required): Ed25519 delegate private key, as hex (with or without `0x`), a Sui `suiprivkey1...` bech32 string, or raw bytes.
- `accountId` (required): Walrus Memory account object ID on Sui.
- `serverUrl`: relayer URL. The default is `https://relayer.memory.walrus.xyz`.
- `namespace`: default namespace for memory isolation. The default is `"default"`.
- `requestTimeoutMs`: deadline in milliseconds for a single relayer request. The default is `30000`. `analyze` and `restore` use their own larger deadline instead.
- `recallTimeoutMs`: deadline in milliseconds for the `/api/recall` request. The default is `15000`.
- `preflightTimeoutMs`: deadline in milliseconds for each preflight fetch and Seal session build. The default is `5000`.

## What is a Seal session?

The Seal session that `preflightTimeoutMs` bounds is a Seal `SessionKey`. The SDK sends it to the relayer in the `x-seal-session` header, and the relayer uses it for Seal decrypt operations. It replaces the legacy `x-delegate-key` header, which carried the delegate private key itself. The session is ephemeral, with a 5-minute time to live (TTL), scoped to the relayer's `packageId`. Building a Seal session contacts Sui, so the SDK gives that step its own deadline.

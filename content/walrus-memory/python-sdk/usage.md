---
title: "Usage"
description: >-
  Async vs sync clients, namespace rules, manual methods, and AI middleware
  for the Walrus Memory Python SDK. Covers Walrus Memory, MemWalSync, and the async remember model.
keywords:
  - Walrus Memory
  - Walrus Memory
  - Python SDK
  - async
  - sync
  - namespace
  - middleware
goal:
  description: Choose between the async Walrus Memory and sync SyncMemWal clients, configure the correct namespace for your data scope, and wire up the client in your Python application.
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
  - What is the difference between Walrus Memory and MemWalSync in the Python SDK?
  - How do namespaces work in the Walrus Memory Python SDK?
  - How does the async remember model work in Walrus Memory?
answer: >-
  The Python SDK provides Walrus Memory (async-native) and MemWalSync (synchronous wrapper)
  with identical APIs. Namespaces isolate memories and can be set per-client or per-call.
  The async remember model returns immediately with a job ID, and you can poll to completion
  with `remember_and_wait` or `wait_for_remember_job`.
---

The Walrus Memory Python SDK provides an async-native client, `MemWal`, and a synchronous wrapper, `MemWalSync`, with identical APIs. Namespaces isolate memories, and you set them per client or per call. `remember` returns a job ID immediately, and you poll to completion with `remember_and_wait` or `wait_for_remember_job`.

The Python SDK exposes one relayer-backed client in two forms, plus middleware:

| Entry point | Import | When to use |
| --- | --- | --- |
| `MemWal` | `from memwal import MemWal` | **Recommended default**, async-native; relayer handles embeddings, Seal, and storage |
| `MemWalSync` | `from memwal import MemWalSync` | Same API surface, synchronous, scripts, notebooks, non-async apps |
| `with_memwal_langchain` / `with_memwal_openai` | `from memwal import ...` | Automatic recall + save as middleware around an existing LLM client |

Detailed pages:

- [Walrus Memory](/walrus-memory/python-sdk/usage/memwal), the default async/sync client and its core methods
- [Manual methods](/walrus-memory/python-sdk/usage/memwal-manual), lower-level `remember_manual` / `recall_manual` / `embed`
- [with_memwal](/walrus-memory/python-sdk/usage/with-memwal), LangChain and OpenAI middleware

## What is the difference between `MemWal` and `MemWalSync`?

`MemWal` is async-native. Every API method is a coroutine:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage.md" target="_blank" className="code-source-link">Source: python-sdk/usage.md</a>

```python
from memwal import MemWal, RecallParams

memwal = MemWal.create(key="...", account_id="0x...", env="prod")
done = await memwal.remember_and_wait("User prefers dark mode.")
result = await memwal.recall(RecallParams(query="preferences"))
await memwal.close()
```

`MemWalSync` wraps it through `asyncio.run()` with the same methods and no `await`. It also works in notebooks: when an event loop is already running, it runs each call in a worker thread:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage.md" target="_blank" className="code-source-link">Source: python-sdk/usage.md</a>

```python
from memwal import MemWalSync, RecallParams

client = MemWalSync.create(key="...", account_id="0x...", env="prod")
client.remember_and_wait("User prefers dark mode.")
result = client.recall(RecallParams(query="preferences"))
client.close()
```

The SDK does not document whether you can safely call `MemWalSync` methods concurrently from multiple threads.

Both support context managers (`async with MemWal.create(...)` / `with MemWalSync.create(...)`) which close the underlying HTTP client on exit.

## How do namespaces work?

- Set a default namespace in `create(...)` when one app or agent uses one boundary
- Pass `namespace=` per call when one client needs multiple boundaries
- If omitted, namespace falls back to the client config, then to `"default"`

Good namespace examples: `todo`, `personal`, `password`, `project-x`. Avoid keeping everything in `"default"` after early testing.

## How does the async remember model work?

`remember` returns a `RememberAcceptedResult` (`job_id`, `status`) as soon as the relayer accepts the request, the Walrus upload and onchain commit happen in a background worker. Three ways to consume it:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage.md" target="_blank" className="code-source-link">Source: python-sdk/usage.md</a>

```python
# 1. Fire and forget the wait — poll later if you need the blob_id
accepted = await memwal.remember("Fact A")

# 2. Submit + poll to completion in one call
done = await memwal.remember_and_wait("Fact B")
print(done.blob_id)

# 3. Poll an earlier job yourself
done = await memwal.wait_for_remember_job(accepted.job_id)
```

Bulk (up to 20 items per call) follows the same pattern with `remember_bulk_async`, `wait_for_remember_jobs`, and `remember_bulk_and_wait`. Polling starts immediately, then grows 1.5× toward a 5s cap with ±25% jitter. Backoff is disabled above the cap.

## Bulk remember limits

A bulk call accepts at most 20 items. The relayer rejects a larger batch instead of truncating it or splitting it for you, so chunk longer lists yourself and call `remember_bulk_and_wait` once for each chunk of 20 or fewer. To fan out without blocking, call `remember_bulk_async` for each chunk and collect the returned `job_ids` to confirm later.

## Relayer environment presets

The `env` argument selects a hosted relayer when you omit `server_url`:

| `env` | Relayer URL |
| --- | --- |
| `prod` | `https://relayer.memory.walrus.xyz` |
| `dev` | `https://relayer.dev.memwal.ai` |
| `staging` | `https://relayer.dev.memwal.ai` |

Use `staging` for testing and `prod` for production credentials. Any explicit `server_url` wins over `env`, and an unknown preset raises `ValueError`. `MemWalSync.create`, `with_memwal_langchain`, and `with_memwal_openai` also accept `env`.

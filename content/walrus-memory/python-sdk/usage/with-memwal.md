---
title: "with_memwal"
description: >-
  Drop-in memory middleware for LangChain and the OpenAI SDK. Automatically recalls
  relevant memories before each LLM call and saves new facts after each response.
keywords:
  - Walrus Memory
  - Walrus Memory
  - Python SDK
  - LangChain
  - OpenAI
  - middleware
  - with_memwal
goal:
  description: Wrap an existing LangChain or OpenAI client with with_memwal() to inject relevant memories before each LLM call and persist notable outputs after each response.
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
  - How do I add Walrus Memory to an existing LangChain or OpenAI client?
  - What does with_memwal_langchain and with_memwal_openai do?
  - How does the Walrus Memory middleware automatically recall and save memories?
answer: >-
  The `with_memwal_langchain` and `with_memwal_openai` wrappers add automatic memory
  to existing LLM clients. Before each call, relevant memories are recalled and injected
  as a system message. After each call, the user message is analyzed for new facts and
  stored asynchronously. Both support options like max_memories, min_relevance, and auto_save.
---

`with_memwal_langchain` and `with_memwal_openai` wrap an existing LLM client with automatic memory management. Before each call, the wrapper recalls relevant memories and injects them. After each call, the wrapper analyzes the user message for new facts in the background (fire-and-forget). The chat call returns without waiting for the save, and a failed save does not raise from that call. To wait for pending saves and surface failures, call `await client.memwal_flush()` (or `client.memwal_flush_sync()` in sync code), which raises if a background save failed, or pass an `on_save_error` callback. The `memwal` package also exports `withMemWal`, an alias for `with_memwal_langchain`. For details, see [What is the `withMemWal` alias?](#what-is-the-withmemwal-alias).

Both integrations import their dependency lazily, install only what you use:

<Tabs groupId="code">
<TabItem value="LangChain" label="LangChain">

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/with-memwal.md" target="_blank" className="code-source-link">Source: python-sdk/usage/with-memwal.md</a>

```bash
$ pip install memwal[langchain]
```

</TabItem>
<TabItem value="OpenAI" label="OpenAI">

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/with-memwal.md" target="_blank" className="code-source-link">Source: python-sdk/usage/with-memwal.md</a>

```bash
$ pip install memwal[openai]
```

</TabItem>
</Tabs>

## LangChain

The examples on this page use `await`, so run them inside an `async def` function, for example one that you start with `asyncio.run()`.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/with-memwal.md" target="_blank" className="code-source-link">Source: python-sdk/usage/with-memwal.md</a>

```python
import os
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage
from memwal import with_memwal_langchain

llm = ChatOpenAI(model="gpt-4o")
smart_llm = with_memwal_langchain(
    llm,
    key=os.environ["MEMWAL_PRIVATE_KEY"],
    account_id=os.environ["MEMWAL_ACCOUNT_ID"],
    env="prod",
    namespace="chatbot-prod",
    max_memories=5,
    min_relevance=0.3,
)

response = await smart_llm.ainvoke([HumanMessage("What are my food allergies?")])
```

Patches both `_agenerate` (async) and `_generate` (sync) on the model instance.

## OpenAI SDK

Works with both `openai.OpenAI` (sync) and `openai.AsyncOpenAI` (async), the wrapper detects which and patches `chat.completions.create` accordingly.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/with-memwal.md" target="_blank" className="code-source-link">Source: python-sdk/usage/with-memwal.md</a>

```python
import os
from openai import AsyncOpenAI
from memwal import with_memwal_openai

client = AsyncOpenAI()
smart_client = with_memwal_openai(
    client,
    key=os.environ["MEMWAL_PRIVATE_KEY"],
    account_id=os.environ["MEMWAL_ACCOUNT_ID"],
    env="prod",
)

response = await smart_client.chat.completions.create(
    model="gpt-4o",
    messages=[{"role": "user", "content": "What are my food allergies?"}],
)
```

For the `withMemWal` alias, which maps to `with_memwal_langchain` and so wraps LangChain chat models, see [What is the `withMemWal` alias?](#what-is-the-withmemwal-alias).

## What it does

**Before generation:**

- Reads the last user message
- Runs `recall()` against Walrus Memory
- Filters by `min_relevance` (default `0.3`)
- Injects matching memories as a system message before the last user message

**After generation:**

- If `auto_save` is `True` (the default), runs `analyze()` on the user message without waiting for the result (fire-and-forget). A failed save does not raise from the chat call; `memwal_flush()` raises it later, and `on_save_error` receives it.
- Extracted facts are stored asynchronously

## Options

Both wrappers accept the same keyword arguments:

| Option | Default | Description |
| --- | --- | --- |
| `key` | Required | Ed25519 delegate key (hex); the examples read it from `MEMWAL_PRIVATE_KEY` |
| `account_id` | Required | Walrus Memory account object ID; the examples read it from `MEMWAL_ACCOUNT_ID` |
| `server_url` | `https://relayer.memory.walrus.xyz` | Explicit relayer URL (wins over `env`) |
| `env` | | Hosted relayer preset: `prod`, `dev`, `staging`, or `local` (see the presets table) |
| `namespace` | `"default"` | Memory namespace |
| `max_memories` | `5` | Max memories injected per request |
| `auto_save` | `True` | Auto-save new facts from the conversation |
| `min_relevance` | `0.3` | Minimum similarity (0–1) to include a memory |
| `debug` | `False` | Verbose logging through the `memwal` logger |

## When to use direct SDK calls instead

Use direct `MemWal` methods when you need precise control over when memory is stored, which text is analyzed, or how recall results are filtered and displayed.

## What is the `withMemWal` alias?

In the Python SDK, `withMemWal` is an alias that maps to `with_memwal_langchain`, so it wraps LangChain chat models. The name mirrors the `withMemWal` middleware in the TypeScript SDK, which you import from `@mysten-incubation/memwal/ai` and which wraps AI SDK models instead.

## How the wrappers choose a relayer

Both `with_memwal_langchain` and `with_memwal_openai` resolve the relayer in this order:

- An explicit `server_url` always wins, even if you also pass `env`.
- `env` applies only when you omit `server_url`. `prod` selects `https://relayer.memory.walrus.xyz`, `dev` and `staging` both select `https://relayer.dev.memwal.ai`, and `local` selects `http://127.0.0.1:8000`.
- If you pass neither, the wrapper uses the default `server_url`, `https://relayer.memory.walrus.xyz`.

An unknown `env` preset raises `ValueError`.

## Which `env` presets are available?

The `env` parameter accepts the following presets:

| `env` | Relayer URL |
| --- | --- |
| `prod` | `https://relayer.memory.walrus.xyz` |
| `dev` | `https://relayer.dev.memwal.ai` |
| `staging` | `https://relayer.dev.memwal.ai` |
| `local` | `http://127.0.0.1:8000` |

`dev` and `staging` select the same relayer. Any other value raises `ValueError`.

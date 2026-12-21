---
title: How AI Agent Memory Works
description: >-
  How AI agents store and recall long-term memory, covering the difference between the context window and persistent memory, short-term versus long-term memory, and how semantic memory works with embeddings and vector search.
keywords:
  - agent memory
  - AI agent memory
  - long-term memory
  - short-term memory
  - context window
  - semantic memory
  - embeddings
  - vector search
  - retrieval-augmented generation
  - persistent memory
goal:
  description: Explain why the LLM context window is not memory, contrast short-term context with persistent long-term storage, and trace how embedding generation and vector search power semantic recall.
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
  - How does AI agent memory work?
  - What is the difference between the context window and long-term memory for AI agents?
  - How do embeddings and vector search enable semantic recall in agent memory?
answer: >-
  AI agent memory is a durable, searchable store kept outside the model so it survives across sessions. The context window is not memory because it resets on every request, holds a fixed token budget, and costs tokens to refill. Long-term memory uses embeddings and vector search to store and retrieve by meaning rather than exact keywords, letting an agent recall relevant context even when the query and the stored text share no words.
---

AI agent memory is a durable, searchable store of what an agent has learned, kept outside the model so it survives across sessions, apps, and workflows. A model on its own starts every session blank, with no record of the last conversation or the decisions it made, and memory is the layer that gives it continuity.

## The context window is not memory

A large language model reads and writes through its context window, the block of tokens it sees on each request. Everything the model knows in the moment lives there, and the model keeps none of it when the request ends. The next request starts fresh unless the earlier text goes back into the context window.

That makes the context window a poor substitute for memory. It holds only a fixed token budget, so an agent's entire history cannot fit into it, and padding it with old turns crowds out room for the current task. It keeps nothing after the request ends, so you must provide persistence from somewhere the model does not control. And it costs tokens and latency to refill, because replaying a long history on every call spends both on material that mostly has no bearing on the current question. Long-term memory sidesteps all three problems by keeping the agent's knowledge outside the prompt and pulling only the relevant pieces back into the context window when the agent needs them.

| **Aspect** | **Context window** | **Long-term memory** |
| --- | --- | --- |
| Lifetime | One request | Persists across sessions |
| Capacity | Fixed token budget | Effectively unbounded |
| Retrieval | Everything, every call | Only the relevant pieces, on demand |
| Where it lives | The model provider, transiently | A store you control |

## Short-term and long-term memory

It helps to think of an agent as having two layers of memory, much as people do. Short-term, or working, memory is the context window: the current conversation, the task at hand, and whatever you have just retrieved. It is fast and immediate but small and fleeting. Long-term memory is a durable store that sits outside the model and holds past conversations, extracted facts, embeddings, and checkpoints. It is large and persistent, and the agent reaches into it deliberately. A working agent uses both, keeping the active task in the context window and retrieving from long-term memory whatever it does not currently hold.

## How long-term memory works

Long-term memory for agents is usually semantic, which means the agent stores and retrieves by meaning rather than by exact keywords. The mechanism behind it is embeddings and vector search. When you store a piece of text, an embedding model converts it into a vector, a list of numbers that captures its meaning, so that two texts about the same idea end up close together even when they share no words. The store saves that vector alongside the original text. Later, when the agent needs context, it embeds the query the same way, and the store returns the entries whose vectors sit closest to the query, ranked by similarity. The agent adds those retrieved memories to its context window and answers with them in hand. This retrieve-then-answer step is the core of the broader retrieval-augmented generation (RAG) pattern.

### Writing a memory

When you write a memory, an embedding model converts the text into a vector, and the vector store saves that vector alongside the original text.

<figure>
  <iframe src="/diagrams/interactive_agent-memory-write_v1.html"
    style={{width:'100%',height:'620px',border:'0'}}
    title="Writing a memory: an embedding model converts the text into a vector. The vector store keeps that vector alongside the original text, so the store can search the vector by meaning and the agent can read the text back."
    loading="lazy"></iframe>
  <figcaption>
    Writing a memory: an embedding model converts the text into a vector, a list of numbers representing its meaning. The vector goes into a vector store that quickly finds nearest neighbors (the stored vectors closest to a query vector). The store keeps the original text alongside the vector. You search the vector, but the agent reads the text.
  </figcaption>
</figure>

### Recalling a memory

When the agent recalls a memory, the same embedding model converts the question into a vector, and the store returns the stored entries whose vectors sit closest to it.

<figure>
  <iframe src="/diagrams/interactive_agent-memory-recall_v1.html"
    style={{width:'100%',height:'480px',border:'0'}}
    title="Recalling a memory: the same embedding model converts the question into a vector in the same space. The vector store searches for the nearest vectors, returns the top matching memories, and adds their original text to the agent's context window."
    loading="lazy"></iframe>
  <figcaption>
    Recalling a memory: the same embedding model converts the question into a vector so it lands in the same space as the stored memories. The store ranks stored vectors by distance, and the closest ones are the most similar in meaning even when they share no words with the question. The agent adds their original text to its context window.
  </figcaption>
</figure>

Semantic recall is what lets an agent answer "How are session tokens issued?" from a memory written as "createSession signs a JWT with a 30-minute TTL," even though the two share almost no words. The embeddings encode meaning, so the match is by concept rather than by string.

### Kinds of long-term memory

Not every memory is a conversation turn. Agents accumulate a few different kinds of long-term memory. Semantic memory is general knowledge and facts, such as how a system works or a user's preferences. Episodic memory is a record of what happened, including past conversations, actions taken, and their outcomes. Procedural memory is how to do things, from reusable steps to learned routines. A single store can hold all three, as long as each item stays individually retrievable by meaning.

## How Walrus memory implements this

Walrus Memory is a long-term memory layer built for agents. It runs the embed, store, and recall loop for you and adds durability, ownership, and verifiability that a plain database does not. Storing a memory with `remember` embeds and saves it, while `recall` embeds your query and returns similar memories from the [memory space](/walrus-memory/fundamentals/concepts/memory-space) you scope it to. The `analyze` operation goes further, extracting discrete facts from a longer passage and storing each as its own memory so that recall stays precise rather than returning one large blob. Because Walrus stores memories durably, they outlive any single process or provider and travel with the agent across apps, and because Sui enforces ownership and access onchain rather than whoever runs the server, control of a memory space stays with its owner. For the durability and ownership details, see [Persistent, Verifiable Memory](/walrus-memory/fundamentals/concepts/verifiable-memory) and [Ownership and Delegates](/walrus-memory/fundamentals/concepts/ownership-and-access).

To build this in practice, follow the [Agent Storage Loop](/walrus-memory/sdk/agent-storage-loop) for the full write-confirm-recall loop, or [Headless SDK Setup](/walrus-memory/sdk/headless-setup) to initialize memory in a server or agent runtime. To weigh Walrus Memory against vector databases and other options, see [Where to Store AI Agent Data](/walrus-memory/fundamentals/concepts/where-to-store-agent-data).

## How do you delete stored memories?

Stored memories have a lifecycle that you manage. You can renew memories before they expire and delete the ones you no longer want, from the dashboard or through the SDK. On the dashboard, the **Delete memories** panel lists each memory with its blob ID, onchain object ID, creation date, and state. Choose **Delete selected (n)** to delete the memories you check, or **Delete all (n)** to delete every memory on the list. Deletion is permanent, and you cannot recover deleted memories, so preview them first. Deleting a memory does not touch any separate Walrus blob you uploaded through another tool, because they are different objects with different owners and lifecycles.

## What happens when a memory expires?

A memory lives only for the epochs you pay for. An epoch is about 2 weeks on Mainnet and about 1 day on Testnet. If a memory reaches its expiry epoch and you do not renew it, the network drops the underlying blob and no one can recover its content. To keep a memory, extend it before it expires, and track each memory's expiry epoch so you can act in time. The memory read API reports a memory's `status` as `"expired"` once its `expires_at` time is in the past, and `"active"` otherwise.

## Memory read API response

A memory read API response lists active and expired memories in `memories` and returns sync metadata alongside them:

```json
{
  "memories": [
    {
      "memory_id": "abc123",
      "namespace_id": "work",
      "blob_id": "blob-xyz",
      "created_at": "2026-08-04T10:00:00Z",
      "updated_at": "2026-08-04T11:30:00Z",
      "size": 2048,
      "agent_id": "agent-abc",
      "package_id": "0xpkg",
      "status": "active",
      "end_epoch": 900,
      "expires_at": "2026-09-15T00:00:00Z",
      "importance": 0.5
    }
  ],
  "deleted": [],
  "must_resync": false,
  "next_cursor": "eyJ1cGRhdGVkX2F0IjouLi59",
  "has_more": false,
  "snapshot_version": 2
}
```

`end_epoch` and `expires_at` can be null until the expiry sweep runs, and `status` reports `active` in that case. The API has no deleted status. A deleted memory leaves `memories` and appears once in `deleted`, the only deletion signal on this endpoint.

---
title: Where to Store AI Agent Data
description: >-
  A decision guide for where to store data for autonomous AI agents, comparing provider-native memory, managed and self-hosted vector databases, and Walrus Memory across persistence, portability, ownership, and verifiability.
keywords:
  - where to store AI agent data
  - AI agent data storage
  - data storage for AI agents
  - vector database for AI agents
  - agent memory storage
  - decision guide
  - Walrus Memory
  - pgvector
  - Qdrant
  - Chroma
  - portability
  - verifiability
  - provider-native memory
  - self-hosted vector database
goal:
  description: Compare provider-native memory, vector databases, and Walrus Memory across persistence, portability, ownership, and verifiability — then select the right store for your agent's data requirements.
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
  - Where should I store data for my AI agent?
  - How does Walrus Memory compare to a vector database for agent storage?
  - What are the trade-offs between provider-native memory, vector databases, and Walrus Memory?
answer: >-
  The main options for AI agent data storage are provider-native memory, managed or self-hosted vector databases, and Walrus Memory. Vector databases provide persistence and semantic recall but require you to manage portability and access control yourself. Walrus Memory adds durable storage on Walrus, onchain ownership enforcement through Sui, cross-app portability, and verifiable integrity without requiring you to operate storage infrastructure.
---

When you give an AI agent long-term memory, you have to decide where that data lives. The choice shapes what the agent can do later: whether its memory survives a restart, moves with the user to another app, stays under the user's control, and can be trusted.

## The options

Most teams choose among four approaches. Provider-native memory is the feature built into an agent platform or model provider. It is the least work to turn on, but the data lives inside that provider and follows its rules. A managed vector database, such as a hosted cloud vector store, hands the running of the database to a provider while you design the schema, generate embeddings, and manage access in your own application. A self-hosted vector database such as pgvector, Qdrant, or Chroma gives you full control of the stack in exchange for operating all of it yourself. Walrus Memory takes a different shape: it runs the embed, store, and recall loop for you, stores your memories on Walrus, and enforces ownership and access onchain through Sui.

## Compare the approaches

The right choice depends on which properties your agent actually needs. The table compares the approaches at the capability level.

| **Property** | **Provider-native memory** | **Vector database (managed or self-hosted)** | **Walrus Memory** |
| --- | --- | --- | --- |
| Persists across sessions | Yes, within that provider | Yes | Yes |
| Semantic recall | Usually | Yes | Yes |
| Portable across apps and providers | No, locked to the provider | You own the data, but you migrate it yourself | Yes, control follows the onchain account |
| Ownership enforced independently | No, the provider decides | At the application layer, by your code | Yes, onchain through Sui |
| Integrity independently verifiable | No | No | Yes, content-addressed blobs plus onchain records |
| Infrastructure you operate | None | Managed: the database. Self-hosted: the full stack | None by default, self-hosting optional |

A vector database already gives you persistence and semantic recall, which is often all a single application needs. What sets Walrus Memory apart is that it adds portability, owner-controlled access enforced onchain, and verifiable integrity without asking you to run storage infrastructure.

## Choose based on what you need

Match each approach to the requirements it fits:

- **Provider-native memory:** Use it when you are prototyping inside one platform and the data never needs to leave it, accepting that you give up portability and independent control.
- **Managed vector database:** Use it when you are building a single application, you want semantic search, and keeping the data inside your own account is enough, because you own the access-control model that surrounds it.
- **Self-hosted vector database:** Use it when you need full control of the stack and are prepared to secure it, and you do not need portability across apps or onchain ownership.
- **Walrus Memory:** Use it when memory should travel with the user or agent across apps, when ownership and access should hold independently of whoever runs the server, when integrity should be verifiable, and when you would rather not operate storage yourself.

These approaches are not mutually exclusive. An agent can keep a small local cache for speed and use Walrus Memory as the durable store of record. Because recall returns a blob ID for each memory, you can always point back to the exact stored item.

## Where Walrus memory fits against a vector database

Teams often frame this decision as choosing the best vector database for AI agents, but a vector database and Walrus Memory solve overlapping but different problems. A vector database is a search index: it stores vectors and returns nearest neighbors. Walrus Memory uses a vector index internally for exactly that, then adds the layer most agent products end up needing anyway. The data outlives the index, because the memories live on Walrus and the vector index is a search layer that `restore` rebuilds from them, so losing the database does not lose the memory. Ownership stops being an application concern, because Sui smart contracts enforce who can read or write a memory space. That rule holds across apps and relayers rather than each application reimplementing it. And portability comes built in, because control follows the onchain account, so a user can move between apps or relayers without exporting and re-importing data. If you only need nearest-neighbor search inside one app, a vector database is simpler. If you need memory that is durable, portable, owner-controlled, and verifiable, that is what Walrus Memory adds on top.

To go deeper, see [How AI Agent Memory Works](/walrus-memory/fundamentals/concepts/how-agent-memory-works) for the concepts, [Persistent, Verifiable Memory](/walrus-memory/fundamentals/concepts/verifiable-memory) for how durability and ownership work, and the [Agent Storage Loop](/walrus-memory/sdk/agent-storage-loop) to build the write-confirm-recall loop with the SDK.

## How does restore rebuild the index?

Durability is a key difference between Walrus Memory and a standalone vector database. Because the memories live on Walrus, losing the vector index does not lose the memory, and `restore` rebuilds the index from Walrus.

`restore(namespace, limit?)` rebuilds missing index entries for a namespace from Walrus. The relayer queries the onchain Walrus blob objects you own, filtered by namespace metadata, and compares them against its database. It then downloads, decrypts, re-embeds, and re-indexes only the missing blobs:

```ts
const result = await memwal.restore("personal");
console.log(`restored=${result.restored} skipped=${result.skipped} total=${result.total}`);
```

In the result, `restored` counts the missing blobs that restore re-indexed, `skipped` counts the blobs the relayer already indexed, and `failed` counts blobs that permanently failed to decrypt. A non-zero `skipped` count is normal and does not indicate a problem. When `truncated` is `true`, the restore is known to be incomplete, so run it again.

Restore excludes blobs the relayer already indexed, then selects up to `limit` (default 10) of the remaining missing blobs, in unspecified order. It has no pagination cursor. Because each run excludes the blobs that earlier runs restored, rerunning restore makes progress through a large namespace, and a larger `limit` restores more blobs per call. Candidate discovery also has a per-owner cap shared across namespaces, so a `restored` count that stops increasing is not proof that restore covered every blob. Restore skips blobs the relayer already indexed, so you can run it more than once safely. For the full flow, see [How Storage Works](/walrus-memory/fundamentals/architecture/how-storage-works).

## How do you know restore has finished?

Restore results also include `source_capped`, which is `true` when the sidecar's owner-wide candidate fetch hits its cap (`min(limit*5, 100)`). It is independent of `truncated`, so read both fields together:

- When `truncated=true`, call restore again. It skips blobs it already restored.
- When `source_capped=true` and `limit < 20`, raising `limit` lets restore see more blobs.
- When `source_capped=true` and `truncated=false`, blobs past the owner-wide candidate cap stay out of reach, and retrying cannot surface them.
- When both fields are `false`, the restore page is finished.

`total` counts only blobs inside the candidate fetch for that call. When you need an exact, unbounded count, query the chain directly for the `Blob` objects the address owns.

The relayer clamps `limit` to 1 to 100, and the TypeScript SDK rejects a `limit` that is not a positive integer. Older relayers might omit `source_capped`, and the SDKs then report `false`, so a `false` from an older relayer does not prove the candidate fetch stayed under the cap.

## Restore limit default

You can omit `limit` when you call `restore`. The TypeScript SDK declares the parameter with a default of 10, which matches the relayer's server default, and the MCP restore tool lists `limit` as not required with the same default. The positive-integer check runs on whatever value the SDK sends, including the default, so it only rejects a `limit` that you pass explicitly as zero, a negative number, or a non-integer.

---
title: "Core Components"
description: >-
  The six core components that make up the Walrus Memory system and how they interact.
  Covers the SDK, Relayer, Smart Contract, Indexer, Walrus storage layer, and the
  Indexed Database with their responsibilities and relationships.
keywords:
  - Walrus Memory
  - Walrus Memory
  - architecture
  - SDK
  - relayer
  - smart contract
  - indexer
  - Walrus
  - pgvector
goal:
  description: Name and describe each of the six Walrus Memory components, explain the role each plays in a memory operation, and trace how they interact during store, recall, and restore.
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
  - What are the core components of the Walrus Memory architecture?
  - How does the Walrus Memory relayer work?
  - What role does the Sui smart contract play in Walrus Memory?
answer: >-
  Walrus Memory consists of six core components: the TypeScript SDK (developer entry point),
  the Relayer (backend service handling encryption, embeddings, and Web3 abstraction), the
  Sui Smart Contract (onchain ownership and access control), the Indexer (syncs onchain state),
  Walrus (decentralized encrypted blob storage), and the Indexed Database (PostgreSQL with
  pgvector for semantic search).
---

Walrus Memory is made up of six core components that work together to give your agents portable, verifiable memory that they fully control.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/fundamentals/architecture/core-components.md" target="_blank" className="code-source-link">Source: fundamentals/architecture/core-components.md</a>

```mermaid
sequenceDiagram
    participant App as Your App
    participant SDK as SDK
    participant Relayer as Relayer
    participant Contract as MemWal Contract
    participant Walrus as Walrus
    participant DB as Indexed Database

    App->>SDK: remember / recall
    SDK->>Relayer: signed request
    Relayer->>Contract: verify key (owner or delegate)
    Contract-->>Relayer: authorized
    Relayer->>Walrus: store / fetch encrypted blob
    Relayer->>DB: store / search vectors
    Relayer-->>SDK: result
    SDK-->>App: response

    Note over Contract,DB: Indexer syncs contract events → DB
```

## What does the SDK do?

The TypeScript SDK is the main entry point for developers. It wraps all Walrus Memory operations into a basic client that your app calls directly.

**Responsibilities:**
- Signs every request with the configured key
- Sends requests to the relayer
- Exposes `remember`, `recall`, `analyze`, `ask`, and `restore` methods

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/fundamentals/architecture/core-components.md" target="_blank" className="code-source-link">Source: fundamentals/architecture/core-components.md</a>

```ts
const memwal = MemWal.create({
  key: process.env.MEMWAL_PRIVATE_KEY!,
  accountId: process.env.MEMWAL_ACCOUNT_ID!,
  serverUrl: process.env.MEMWAL_SERVER_URL,
  namespace: "my-app",
});

const job = await memwal.remember("User prefers dark mode.");
await memwal.waitForRememberJob(job.job_id);
```

## How does the relayer work?

The relayer is the backend service that processes all SDK requests. It abstracts all Web3 complexity behind a familiar REST API, developers interact with Walrus Memory using standard HTTP calls, while the relayer handles blockchain transactions, encryption, and decentralized storage behind the scenes.

This means Web2 developers can integrate Walrus Memory without touching wallets, signing transactions, or understanding Sui directly. The relayer can also sponsor transaction fees and storage costs on behalf of users, removing onchain friction entirely.

**Responsibilities:**
- Exposes a Web2-friendly REST API for all memory operations
- Verifies key authorization against the smart contract
- Generates embeddings for memory content
- Encrypts and decrypts memory payloads
- Uploads and downloads blobs to/from Walrus
- Stores and searches vector metadata in the indexed database
- Scopes all operations to `owner + namespace` (with Seal encryption bound to the app's package ID)
- Can sponsor transaction and storage fees for user requests

:::note
Because the relayer handles encryption and plaintext data, you are placing trust in the relayer operator. This is a deliberate trade-off for developer experience. If you need full control over that trust boundary, you can [self-host](/walrus-memory/relayer/self-hosting) your own relayer, or use the [manual client flow](/walrus-memory/sdk/usage) to handle encryption and embedding entirely on the client side (recommended for Web3-native users). See [Trust  and  Security Model](/walrus-memory/fundamentals/architecture/data-flow-security-model) for details.
:::

You can use the [managed relayer](/walrus-memory/relayer/public-relayer) to get started, [self-host](/walrus-memory/relayer/self-hosting) your own, or use the manual client flow for full client-side control.

## What role does the smart contract play?

The Sui smart contract is the source of truth for ownership and access control.

**Responsibilities:**
- Defines who owns a Walrus Memory account
- Stores which delegate keys are authorized
- Enforces access rules on every request (verified by the relayer)
- Emits events when accounts or delegates change

The contract doesn't store memory content, it only manages identity and permissions.

## What does the indexer do?

The indexer keeps the backend in sync with onchain state so the relayer doesn't need to query the blockchain on every request. It runs asynchronously, outside the request path that the sequence diagram shows, so the indexed database has 2 separate write paths: the relayer writes and searches vector metadata while handling a request, while the indexer writes account data on its own schedule. The relayer does not call the indexer. Instead, the indexer continuously syncs contract events into the indexed database, as the `Indexer syncs contract events → DB` note in the diagram indicates.

**Responsibilities:**
- Reads Walrus Memory contract events from Sui checkpoints (account creation, owner deactivation), tracking its position in the `watermarks` table
- Writes new accounts to the `accounts` table and owner deactivations to the `account_owner_deactivations` table in the indexed database
- Enables fast lookups for the relayer during request verification

## What does Walrus store?

Walrus is the decentralized storage layer where encrypted memory payloads live.

**Responsibilities:**
- Stores encrypted blobs durably across a decentralized network
- Returns blobs on demand for decryption and recall
- Carries blob metadata (including namespace) for discovery during restore

Walrus is an external protocol, Walrus Memory uses it as infrastructure, not as something you interact with directly.

## What does the indexed database do?

PostgreSQL with the [pgvector](https://github.com/pgvector/pgvector) extension serves as the local search and sync layer.

**Key tables:**
- `vector_entries`, stores 1536-dimensional embeddings linked to Walrus blob IDs, with an HNSW index for fast cosine similarity search
- `delegate_key_cache`, caches delegate key → account mappings for fast auth
- `accounts`, synced by the indexer for account lookups
- `watermarks`, tracks each indexer pipeline's checkpoint position

**Responsibilities:**
- Stores vector embeddings for semantic search during recall
- Stores the accounts that the indexer syncs, and caches the delegate key to account mappings that the relayer resolves during authentication
- Scopes all queries to `owner + namespace` (package ID provides cross-deployment isolation through Seal)

This is an operational component, it makes recall fast and keeps onchain lookups efficient, but the encrypted source of truth always lives on Walrus. If the database is lost, the [restore flow](/walrus-memory/sdk/usage/memwal) can rebuild it from Walrus.

## What happens during restore

Restore follows a different path from store and recall. Instead of reading vector rows from the indexed database, the relayer goes back to Walrus and Sui:

1. The relayer queries the onchain Walrus `Blob` objects that the owner holds, filtered by the namespace metadata attached at write time.
2. It compares the results against the indexed database to find the blobs it already indexed.
3. It downloads, decrypts, re-embeds, and re-indexes only the missing blobs. It preserves each memory's `created_at` from the Sui creation transaction timestamp of its `Blob` object.

Each call processes up to `limit` blobs (default 10). Restore skips blobs the relayer already indexed, so you can run it more than once safely.

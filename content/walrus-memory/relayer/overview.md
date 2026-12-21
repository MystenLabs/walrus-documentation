---
title: "Relayer Overview"
description: >-
  The Walrus Memory relayer is the backend service that turns SDK calls into memory operations. It handles authentication, embedding, SEAL encryption, Walrus storage, and vector search on behalf of the user via delegate keys.
keywords:
  - Walrus Memory
  - Walrus Memory
  - relayer
  - backend architecture
  - SEAL encryption
  - vector search
goal:
  description: Describe what the relayer does at each step of a memory operation, explain its architecture (Rust Axum backend + TS sidecar), and identify the trust boundary it operates within.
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
  - "What does the Walrus Memory relayer do?"
  - "How is the Walrus Memory relayer architected?"
  - "What is the trust boundary of the Walrus Memory relayer?"
answer: >-
  The Walrus Memory relayer is a Rust (Axum) backend service with a TypeScript sidecar that authenticates requests via Ed25519 delegate keys, generates embeddings, encrypts data through SEAL, uploads encrypted blobs to Walrus, and stores searchable vectors in PostgreSQL with pgvector. It supports rate limiting, a key pool for parallel uploads, and can be self-hosted or run in a TEE for reduced trust requirements.
---

The relayer is the backend that turns SDK calls into memory operations. Using a delegate key signed by the client, it handles the critical workflows, embedding, encryption, storage, and search, on behalf of the user.

## What does the relayer do?

- **Authenticates requests** by verifying Ed25519 signatures against onchain delegate keys, then resolving the owner and account context
- **Generates embeddings** for text using an OpenAI-compatible API (default model: `text-embedding-3-small`, 1536 dimensions)
- **Encrypts and decrypts** data through the [Seal sidecar](#how-is-the-relayer-architected), bound to the owner's address and the Walrus Memory package ID
- **Uploads and downloads** encrypted blobs to Walrus, with the server wallet covering storage costs
- **Stores and searches vectors** in PostgreSQL (pgvector), scoped by memory space (`owner + namespace`)
- **Orchestrates higher-level flows** like `analyze` (LLM-based fact extraction using `gpt-4o-mini`) and `ask` (memory-augmented Q&A)
- **Restores memory spaces** by querying onchain blobs, decrypting, re-embedding, and re-indexing anything missing from the local database
- **Cleans up expired blobs** reactively, when Walrus returns 404 during recall, the relayer deletes the stale vector entries from the database

## How is the relayer architected?

The relayer is a Rust service (Axum) that manages a TypeScript sidecar process for Seal and Walrus operations that require the `@mysten/seal` and `@mysten/walrus` SDKs.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/overview.md" target="_blank" className="code-source-link">Source: relayer/overview.md</a>

```mermaid
flowchart LR
    Client["SDK / App"]

    %% ===== HOST =====
    subgraph Host["Relayer Host"]
        direction LR

        Axum["Rust Relayer (Axum)<br>Auth + routes"]
        Sidecar["TypeScript Sidecar<br>SEAL + Walrus"]

        %% container backend
        subgraph Stack
            direction TB
            DB["PostgreSQL + pgvector"]
            Sui["Sui RPC"]
            AI["Embedding / LLM API"]
        end
    end

    %% external
    Seal["SEAL key servers"]
    Walrus["Walrus"]

    %% flows
    Client --> Axum

    %% chỉ nối vào container (qua node đầu)
    Axum --> DB

    %% sidecar
    Axum --> Sidecar
    Sidecar --> Seal
    Sidecar --> Walrus  
```

The Rust server starts the sidecar automatically when it boots. By default, the sidecar communicates over plain HTTP, not HTTPS, on `localhost:9000`. To change this, set `SIDECAR_URL` (see [Sidecar URL configuration](#sidecar-url-configuration)). If the sidecar fails to start, the relayer exits immediately.

### Sui RPC transport

The relayer reaches Sui over gRPC. Set `SUI_GRPC_URL` to a Sui gRPC fullnode URL: release builds of the relayer exit at startup without it, because they verify the Seal policy package over gRPC before serving requests. The same setting covers the write path (Walrus register and certify, Seal, and Enoki build) and the blob query and restore path. The sidecar also reads `SUI_GRPC_URL` and falls back to the network's public fullnode. For configuration details, see [Self-Hosting](/walrus-memory/relayer/self-hosting) and the [Environment Variables](/walrus-memory/reference/environment-variables) reference.

## Key pool

For the `analyze` endpoint (which stores multiple facts concurrently), the relayer supports a pool of Sui private keys (`SERVER_SUI_PRIVATE_KEYS`). With a single key, uploads signed by that key run one after another (per-signer serialization), which slows down requests that store many facts at once. The relayer assigns each upload to the least-loaded key in the pool, breaking ties in round-robin order, so concurrent uploads spread across keys instead of queueing behind one signer.

## Rate limiting  and  abuse prevention

To prevent spam and ensure stability, the relayer implements a cost-weighted, multi-layered rate limiting system backed by a Redis sliding window.

### Cost-weighted points
Because endpoints have different computational and storage costs, they consume varying amounts of "points":
- `/api/remember/bulk` (embed, encrypt, and upload many memories in one request) = **10 points**
- `/api/analyze` (LLM extraction, then embed, encrypt, and upload each fact) = **5 points**, plus **1 point** per extracted fact
- `/api/remember` (embed, encrypt, upload) = **5 points**
- `/api/restore` and `/api/remember/manual` = **3 points**
- `/api/ask` (recall + LLM answering) = **2 points**
- **Basic endpoints** (for example, `/api/recall`) = **1 point**

### Types of limits  and  terminology
1. **Per Account (User)**: The "Account" or "User" refers to the Sui address of the actual user (identified by `auth.owner`). Account limits are:
   - **60 points / minute** (burst limit)
   - **500 points / hour** (sustained limit)
2. **Per Delegate Key (Instance)**: A delegate key is the throwaway ed25519 key pair running directly on the client instance (for example, in a browser extension or a specific device). To mitigate the risk if a specific ephemeral delegate key is compromised, each key is independently limited to **30 points / minute**.
3. **Storage Quota**: Each account is limited to a total of **1 GB** of Walrus blob storage.

For self-hosted deployments, *all* of these limits and quotas can be fully configured through environment variables. See [Self-Hosting](/walrus-memory/relayer/self-hosting) for configuration details.

## Single-instance design

Each relayer deployment is tied to a single Walrus Memory package ID (`MEMWAL_PACKAGE_ID`). The package ID is used for Seal encryption key derivation and Walrus blob metadata. Queries in the vector database are scoped by `owner + namespace`, while the package ID provides cross-deployment isolation at the encryption layer.

:::note
The current relayer only supports a single active package ID at a time. If you deploy a separate Walrus Memory contract, you need to run a separate relayer instance with its own database.
:::

## What is the relayer's trust boundary?

In the default SDK path, the relayer sees plaintext data because it handles encryption and embedding on your behalf. This is a deliberate trade-off for developer experience, it means Web2 developers don't need to manage cryptographic operations.

If you need to minimize this trust, you can [self-host](/walrus-memory/relayer/self-hosting)
the relayer, run the [TEE deployment pattern](/walrus-memory/relayer/nautilus-tee),
or use the [manual client flow](/walrus-memory/sdk/usage/memwal-manual) to handle encryption
and embedding entirely on the client side. See
[Trust  and  Security Model](/walrus-memory/fundamentals/architecture/data-flow-security-model)
for the full breakdown.

## Sidecar URL configuration

`SIDECAR_URL` takes a full absolute URL, including the scheme, host, and port, not a port number alone. When you leave the variable unset, the relayer uses `http://localhost:9000`. If you set `SIDECAR_SEAL_URL` to route Seal calls separately, it must also be a valid absolute URL, or the relayer stops at startup.

## What is Enoki build?

Enoki is a transaction sponsorship service. When Enoki sponsorship is enabled, the sidecar builds the Walrus register transaction kind with its Sui client, then sends it to the Enoki `/transaction-blocks/sponsor` endpoint. Enoki returns sponsored transaction bytes that the uploader key signs, so the uploader wallet does not act as the gas owner. Because the sidecar builds the transaction through its Sui client, the Enoki build step uses the same Sui transport as Walrus register and certify. Expired or missing Enoki sponsorships count as transient errors, and the relayer treats them as refundable infrastructure failures.

## What happens when the sidecar becomes unhealthy?

After startup, a sidecar watchdog in the relayer checks the sidecar health endpoint, and the separate Seal sidecar endpoint when you configure one, every 30 seconds by default. A successful check resets the failure count. After 6 consecutive failed checks (about 3 minutes), the relayer stops the sidecar and exits with status 1. Your supervisor, for example Kubernetes or Railway, then restarts the whole container with a fresh sidecar. Until the restart, `/health` reports `write_ready:false`, Seal calls return 503, and Walrus uploads fail with 500. The relayer does not restart the sidecar in place.

To tune the watchdog, set `SIDECAR_WATCHDOG_INTERVAL_SECS`, `SIDECAR_WATCHDOG_TIMEOUT_SECS`, and `SIDECAR_WATCHDOG_MAX_FAILURES`.

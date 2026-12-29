---
title: Self-Hosting
description: >-
  Guide to self-hosting the Walrus Memory relayer, covering environment variables, database setup, horizontal scaling, and Seal key server configuration for running your own dedicated Walrus Memory backend.
keywords:
  - Walrus Memory
  - Walrus Memory
  - self-hosting
  - relayer deployment
  - environment variables
  - Seal configuration
goal:
  description: "Deploy a self-hosted Walrus Memory relayer: provision a database with pgvector, configure a server wallet, set environment variables, and verify health before routing SDK traffic to it."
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
  - "How do I self-host the Walrus Memory relayer?"
  - "What environment variables are required for a self-hosted Walrus Memory relayer?"
  - "How do I configure Seal key servers for a self-hosted Walrus Memory deployment?"
answer: >-
  Self-hosting the Walrus Memory relayer involves running the Rust relayer with its TypeScript sidecar, pointed at a PostgreSQL database with pgvector. Required environment variables include DATABASE_URL, MEMWAL_PACKAGE_ID, MEMWAL_REGISTRY_ID, a server Sui private key, and SIDECAR_AUTH_TOKEN. You scale horizontally by sharing the same database, Redis cluster, and key pool across multiple instances behind a load balancer.
---

Self-hosting means running your own relayer, either pointing at an existing Walrus Memory package ID or deploying an entirely new Walrus Memory instance with your own contract, database, and server wallet.

The managed relayer that Walrus Foundation provides is a reference implementation. You can also build your own implementation that fits the same API surface with custom logic. You can run the reference implementation as your own self-hosted relayer.

If you want the default relayer-handled SDK flow while reducing trust in the host operator, see the [TEE Deployment Pattern](/walrus-memory/relayer/nautilus-tee).

## Who self-hosts the relayer and when?

Two primary personas typically self-host the relayer:

1. **Builders and teams:** Self-hosting for their own agentic needs or internal team usage, keeping the trust boundary, encryption, and embeddings under their control.
2. **Infrastructure operators and managed service providers (MSPs):** Hosting the relayer as a reliable platform or service for other external development teams and agentic builders.

The most common reasons to self-host include:

- **Control the trust boundary:** Keep plaintext, encryption, and embedding under your own control rather than trusting a third party.
- **Run your own Walrus Memory instance:** Deploy your own contract with a separate package ID, Seal encryption keys, and hard data isolation.
- **Choose your own embedding provider:** Use your own OpenAI-compatible API and credentials.
- **Guarantee availability:** The managed relayer carries no service-level agreement (SLA).

## Data isolation with namespaces

With the current architecture, Walrus Memory isolates data strictly by **User (Owner address)** and **Namespace**. The relayer scopes all vector searches and storage operations by `owner + namespace`, so multiple agents or applications can safely share the same relayer deployment by using different namespaces or operating under different delegate keys.

## How to scale the relayer horizontally

If you are a managed service provider or need to handle high agentic throughput, you can horizontally scale your hosted relayer natively. To run multiple instances of the relayer behind a load balancer for the same account and package ID:

1. Point all relayer instances to the **same PostgreSQL database**.
2. Supply the **same `SERVER_SUI_PRIVATE_KEYS` pool** to all instances so they can seamlessly execute concurrent Walrus uploads.
3. Configure the **same Redis cluster** (`REDIS_URL`) across all nodes so that the rate limiter sliding window accurately tracks global user quotas across your deployment.

## What does a self-hosted backend run?

A self-hosted Walrus Memory backend has:

| **Component** | **Location** | **Description** |
|-----------|----------|-------------|
| **Rust relayer** | `services/server` | Axum HTTP server for auth, routing, embedding, and vector search |
| **TypeScript sidecar** | `services/server/scripts` | Seal encrypt and decrypt, Walrus upload, blob query (uses `@mysten/seal` and `@mysten/walrus`) |
| **PostgreSQL + pgvector** | External | Vector storage, auth cache, indexer state |
| **Indexer** (recommended) | `services/indexer` | Reads Sui checkpoints, syncs account data into PostgreSQL |

The Rust relayer starts the TypeScript sidecar as a child process on boot. They communicate over HTTP (`localhost:9000` by default). If the sidecar fails to start within 15 seconds, the relayer exits.

## Quick start

If you do not already have PostgreSQL + pgvector running, start it with:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```bash
$ docker compose -f services/server/docker-compose.yml up -d postgres
```

Copy the example environment file, set the [required environment variables](#required) in `services/server/.env`, and then run the relayer. The command below builds in debug mode for local development; for production use a release build, and note that release builds exit at startup when `SUI_GRPC_URL` is unset:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```bash
$ cp services/server/.env.example services/server/.env
$ cd services/server/scripts
$ npm ci
$ cd ..
$ cargo run
```

Then check:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```bash
$ curl http://localhost:8000/health
```

## Which environment variables does the relayer use?

The relayer reads its configuration from environment variables, grouped by how likely you are to need them.

### Required

- `DATABASE_URL`
- `MEMWAL_PACKAGE_ID`
- `MEMWAL_REGISTRY_ID`
- `SERVER_SUI_PRIVATE_KEY` or `SERVER_SUI_PRIVATE_KEYS`
- `SUI_GRPC_URL`
- `SIDECAR_AUTH_TOKEN`: Shared secret for Rust-to-sidecar calls. The sidecar refuses to start without it.

### Recommended

- `OPENAI_API_KEY`: Enables real embeddings (falls back to mock embeddings without it).
- `OPENAI_API_BASE`: Point to an OpenAI-compatible provider like OpenRouter.

### Optional rate limits and storage

By default, the relayer enforces rate limits and storage quotas through Redis to prevent abuse. You can customize these limits:

- `RATE_LIMIT_REQUESTS_PER_MINUTE`: Maximum burst weighted-requests per minute per user (default: 60).
- `RATE_LIMIT_REQUESTS_PER_HOUR`: Maximum sustained weighted-requests per hour per user (default: 500).
- `RATE_LIMIT_DELEGATE_KEY_PER_MINUTE`: Maximum weighted-requests per minute per delegate key (default: 30).
- `RATE_LIMIT_STORAGE_BYTES`: Maximum storage per user in bytes (default: 1GB, `1073741824`).
- `REDIS_URL`: Required to track sliding windows for rate limits (default: `redis://localhost:6379`).

### Defaults

- `PORT` defaults to `8000`.
- `SIDECAR_URL` defaults to `http://localhost:9000`.
- `SUI_NETWORK` defaults to `mainnet`.
- `SUI_RPC_URL`, Walrus endpoints, and `WALRUS_PACKAGE_ID` fall back to network defaults based on `SUI_NETWORK`.
- `SEAL_SERVER_CONFIGS` and `SEAL_KEY_SERVERS` are optional overrides for encrypt and decrypt; prefer `SEAL_SERVER_CONFIGS` for custom committees. See [Seal key server configuration](#how-to-configure-seal-key-servers) for both variables.
- `WALRUS_AGGREGATOR_URLS` can add comma-separated proxy or aggregator candidates for cold-read tail racing after Redis cache misses.
- `WALRUS_SKIP_CONSISTENCY_CHECK=false` by default; enable only for trusted Walrus Memory-written cold reads after accepting the consistency tradeoff.
- The sidecar Walrus upload route defaults storage `epochs` by network: `5` on `testnet`, `3` on `mainnet` (unless the request passes `epochs`). Both the request value and the `WALRUS_STORAGE_EPOCHS` override cap at `15`; an over-cap override falls back to the network default.
- `SEAL_THRESHOLD` defaults to `min(2, total configured server weight)`. A single committee server config defaults to threshold `1`.

### Server keys

- `SERVER_SUI_PRIVATE_KEY` is the main server key.
- `SERVER_SUI_PRIVATE_KEYS` is a comma-separated key pool for parallel Walrus uploads.
- If you set both, the key pool takes priority for uploads.

### Sui RPC transport (gRPC)

The relayer talks to Sui over gRPC. Set `SUI_GRPC_URL` to a Sui gRPC full node URL. Release builds of the relayer exit at startup when it is unset, because they verify the Seal policy package over gRPC before serving requests.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```env
# Sui gRPC full node (testnet example)
SUI_GRPC_URL=https://fullnode.testnet.sui.io
```

This one variable covers both the write path (Walrus register and certify, Seal, and Enoki build) and the blob query and restore path, which uses gRPC `listOwnedObjects` and `getDynamicField`. The sidecar reads the same variable and falls back to the network's public full node. `SUI_RPC_URL` is a legacy setting: the relayer still reads it, but only JSON-RPC fallback paths that release builds do not reach use it.

:::info
`SUI_GRPC_URL` must point at a gRPC endpoint. The relayer parses the URL at startup and exits if the URL is malformed. A well-formed URL that points at a host that does not serve gRPC passes startup, because the client connects lazily, and the failure surfaces on the first gRPC call. Verify the endpoint before you deploy.
:::

## Package contract IDs

Use the IDs that match your target network.

### Staging (Testnet)

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```env
SUI_NETWORK=testnet
MEMWAL_PACKAGE_ID=0x0a625e2db2af6f591a4c80a3d8551ddf11656089cc3a20c5e9e7f8fb75b9265c
MEMWAL_REGISTRY_ID=0x736aef9906798fca4460490ccdf8e8502ef170122dc26ecae32111b78c6b42dd

```

### Production (Mainnet)

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```env
SUI_NETWORK=mainnet
MEMWAL_PACKAGE_ID=0xe7c16fbea0560e7057e2bf7422feaa4fb313749fc69c9e9092fac7a33b81d7f5
MEMWAL_REGISTRY_ID=0x8bf82c9e09e36b8d1c38298f68b7cb68e7b8762887e7592add9986d5e9cf199f
```

## How to configure Seal key servers

Two variables control which Seal key servers the sidecar uses. `SEAL_KEY_SERVERS` takes a comma-separated list of independent key server object IDs. `SEAL_SERVER_CONFIGS` takes a JSON array of server entries (`objectId`, optional `weight`, `aggregatorUrl`, and an `apiKeyName` and `apiKey` pair); committee entries require an `aggregatorUrl`. If you set both, the sidecar uses `SEAL_SERVER_CONFIGS` and ignores `SEAL_KEY_SERVERS`. Prefer `SEAL_SERVER_CONFIGS` for custom committees.

If you set neither `SEAL_SERVER_CONFIGS` nor `SEAL_KEY_SERVERS`, the sidecar uses built-in defaults for the selected `SUI_NETWORK`. On `testnet`, the default remains Mysten's original independent key server pair so existing encrypted memories remain decryptable:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```env
SEAL_KEY_SERVERS=0x73d05d62c18d9374e3ea529e8e0ed6161da1a141a94d3f76ae3fe4e99356db75,0xf5d14a81a982144ae441cd7d64b09027f116a468bd36e7eca494f750591623c8
```

On `mainnet`, the default remains the legacy independent key server pair until Mysten publishes an official committee aggregator.

Use `SEAL_SERVER_CONFIGS` to opt into a committee key server. Committee entries require an `aggregatorUrl`, for example:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```env
SEAL_SERVER_CONFIGS=[{"objectId":"0x...","weight":1,"aggregatorUrl":"https://seal-aggregator.example.com"}]
```

Mysten's official Testnet committee aggregator is:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/self-hosting.md" target="_blank" className="code-source-link">Source: relayer/self-hosting.md</a>

```env
SEAL_SERVER_CONFIGS=[{"objectId":"0xb012378c9f3799fb5b1a7083da74a4069e3c3f1c93de0b27212a5799ce1e1e98","weight":1,"aggregatorUrl":"https://seal-aggregator-testnet.mystenlabs.com"}]
```

Although that committee is 3-of-5 internally, Seal exposes it to the SDK as one logical server config. The aggregator handles the internal committee threshold, so leave `SEAL_THRESHOLD` unset or set it to `1` when using this committee config. Because it uses a different key server object, do not switch an existing deployment to it until you migrate or re-encrypt older data.

:::warning
Changing Seal key server defaults only affects new encryption. If a deployment has already encrypted memories with the Testnet independent key servers, keep those servers as the default or pin them with `SEAL_KEY_SERVERS` until you migrate or re-encrypt the data. Otherwise, recall and restore for older blobs might fail to decrypt.
:::

Use the official key server configuration where possible.

:::info
`VITE_MEMWAL_PACKAGE_ID` and `VITE_MEMWAL_REGISTRY_ID` are frontend environment variables for the app or playground, not for the relayer.
:::

## How to set up the database

The relayer requires PostgreSQL with the `pgvector` extension. The relayer runs migrations automatically on boot, creating these tables:

- `vector_entries`: 1536-dimensional embeddings with HNSW index for cosine similarity search.
- `delegate_key_cache`: Auth optimization (delegate key to account mapping).
- `accounts`: The indexer populates this table (account to owner mapping).
- `indexer_state`: Legacy cursor table from the event-polling indexer. The current indexer does not write to it.

See [Database Sync](/walrus-memory/indexer/database-sync) for the full schema.

## Operational notes

- The server starts the sidecar automatically on boot. If sidecar startup fails, the relayer exits.
- Database migrations run automatically on boot (install `pgvector` as a PostgreSQL extension beforehand).
- Connection pool: 10 max connections (relayer), 3 max connections (indexer).
- `/health` is the basic service check, `/metrics` exposes Prometheus metrics, and API routes live under `/api/*`.
- The indexer records which owner has an account. Delegate-key authentication does not scan `AccountRegistry`; a cold key needs `x-account-id` or `MEMWAL_ACCOUNT_ID`.
- Without `OPENAI_API_KEY`, the server uses deterministic mock embeddings (hash-based), useful for local testing but not production.
- Use `LOG_FORMAT=json` in production and see [Observability](/walrus-memory/relayer/observability) for dashboards and alerts.

## Run the indexer

The indexer is optional for development. Without it, the `accounts` table stays empty, so the account existence check and the owner-token route do not see any accounts. Delegate-key authentication does not depend on it. For production, run the `memwal-indexer` binary from `services/indexer`. It reads Sui checkpoints from a remote checkpoint store:

```bash
$ cd services/indexer
$ cargo run --release -- --remote-store-url <CHECKPOINT_STORE_URL> --first-checkpoint <CHECKPOINT>
```

Set `--first-checkpoint` to a checkpoint at or before the one that published your Walrus Memory package, so the indexer sees every `AccountCreated` event.

Pass the checkpoint store for your network to `--remote-store-url`:

- Mainnet: `https://checkpoints.mainnet.sui.io`
- Testnet: `https://checkpoints.testnet.sui.io`

The `--first-checkpoint` flag only seeds a pipeline that has no watermark row. After that, the indexer resumes from its stored watermark and ignores the flag. For example, on Testnet:

```bash
$ cd services/indexer
$ cargo run --release -- --remote-store-url https://checkpoints.testnet.sui.io --first-checkpoint 360074900 --db-connection-pool-size 10
```

Run exactly 1 indexer per database.

The indexer also reads these environment variables:

- `DATABASE_URL` (required): PostgreSQL connection string.
- `MEMWAL_PACKAGE_ID` (required): Walrus Memory contract package ID to filter events.

## How does the relayer weight requests?

The rate limits count weighted requests, not raw requests. The relayer's rate limiting middleware covers the signed `/api/*` routes, such as `remember`, `recall`, `analyze`, and `ask`, and charges each request a weight against all 3 limits (per delegate key, per-account burst, and per-account sustained). Routes not listed here cost 1:

- `remember/bulk`: 10
- `analyze`: 5, plus 1 for each fact
- `remember`: 5
- `remember/manual`: 3
- `restore`: 3
- `ask`: 2
- `embed`: 2
- `recall`: 1

The relayer normalizes a trailing slash in the path before it looks up the weight. The owner-scoped read API (`/v1/owners/{owner}/{namespaces,memories,agents}`) does not spend this budget, because it has its own dedicated rate limit. When a request exceeds any limit, the relayer returns `429 Too Many Requests` with a JSON body and a `Retry-After` header.

## How to change the sidecar port

If **port 9000** is already in use, set `SIDECAR_PORT` to a free port and set `SIDECAR_URL` to the matching loopback URL, for example `SIDECAR_PORT=9100` and `SIDECAR_URL=http://localhost:9100`. The sidecar listens on `SIDECAR_PORT`, and the Rust relayer reaches it through `SIDECAR_URL`. With a loopback `SIDECAR_URL`, the sidecar also binds a Seal listener on the next port. For the default `http://localhost:9000`, that listener uses `127.0.0.1:9001`, so keep both ports free.

## How to point the SDK at your relayer

To route SDK traffic to your self-hosted relayer, set the `serverUrl` field in the config object that you pass to `MemWal.create`. Use the public URL of your relayer in place of a managed relayer URL such as `https://relayer.memory.walrus.xyz`. The other fields, `key`, `accountId`, and `namespace`, work the same way as with the managed relayer.

---
title: "Database Sync"
description: >-
  How the Walrus Memory indexer syncs account data into PostgreSQL with pgvector,
  including table schemas, indexes, and similarity search for recall queries.
keywords:
  - Walrus Memory
  - Walrus Memory
  - indexer
  - PostgreSQL
  - pgvector
  - database sync
goal:
  description: Identify the PostgreSQL tables and indexes that power the indexer and relayer, explain how pgvector HNSW enables cosine similarity search, and locate relevant tables when debugging lookup failures.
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
  - "What database tables does the Walrus Memory indexer use?"
  - "How does Walrus Memory perform similarity search with pgvector?"
  - "How does the Walrus Memory indexer sync onchain data to PostgreSQL?"
answer: >-
  The indexer syncs account data into PostgreSQL so the relayer can resolve ownership
  without hitting the blockchain. Key tables include vector_entries (stores embeddings
  linked to encrypted Walrus blobs), delegate_key_cache, accounts, and indexer_state.
  Recall queries use pgvector's HNSW cosine distance index for fast similarity search.
---

The indexer syncs account data into PostgreSQL so the relayer can resolve ownership quickly without hitting the blockchain on every request.

## What database tables does the indexer use?

Both the relayer and the indexer connect to the same PostgreSQL instance (with the `pgvector` extension enabled). Migrations run automatically on boot.


### `vector_entries`

The primary search table, stores vector embeddings linked to encrypted Walrus blobs.

| Column | Type | Description |
|--------|------|-------------|
| `id` | `TEXT` (PK) | UUID for this entry |
| `owner` | `TEXT` | Owner's Sui address |
| `namespace` | `TEXT` | Namespace label (default: `"default"`) |
| `blob_id` | `TEXT` | Walrus blob ID pointing to the encrypted payload |
| `embedding` | `vector(1536)` | 1536-dimensional vector embedding (pgvector) |
| `created_at` | `TIMESTAMPTZ` | Insertion timestamp |

**Indexes:**
- `idx_vector_entries_owner`, B-tree on `owner`
- `idx_vector_entries_blob_id`, B-tree on `blob_id`
- `idx_vector_entries_owner_ns`, composite B-tree on `(owner, namespace)` for scoped queries
- `idx_vector_entries_embedding`, HNSW on `embedding` using `vector_cosine_ops` for fast similarity search

### `delegate_key_cache`

Auth optimization, caches the mapping from delegate public key to account, so the relayer doesn't need to scan the onchain registry on every request.

| Column | Type | Description |
|--------|------|-------------|
| `public_key` | `TEXT` (PK) | Hex-encoded Ed25519 public key |
| `account_id` | `TEXT` | MemWalAccount object ID |
| `owner` | `TEXT` | Owner's Sui address |
| `cached_at` | `TIMESTAMPTZ` | When this mapping was cached |

The cache is populated lazily during auth. If a cached entry becomes stale (key was removed onchain), the relayer re-resolves from the chain and updates the cache.

### `accounts`

Populated by the indexer, maps owner addresses to their MemWalAccount object IDs.

| Column | Type | Description |
|--------|------|-------------|
| `account_id` | `TEXT` (PK) | MemWalAccount object ID |
| `owner` | `TEXT` (unique) | Owner's Sui address |
| `created_at` | `TIMESTAMPTZ` | When this row was indexed |

### `indexer_state`

A legacy table from the event-polling indexer, which stored its position in this table as an event cursor. The relayer's initial migration still creates it, but the current indexer does not write to it. Instead, the current indexer processes Sui checkpoints through the Sui checkpoint-ingestion framework and records its progress as a checkpoint watermark: a marker of the last checkpoint it processed, so it resumes from that point after a restart.

| Column | Type | Description |
|--------|------|-------------|
| `key` | `TEXT` (PK) | State key (for example, `"event_cursor"`) |
| `value` | `TEXT` | JSON-serialized cursor (`txDigest` + `eventSeq`) |

## Why does the indexer sync data to PostgreSQL?

- **Constant-time account lookup**, the relayer checks `delegate_key_cache` and `accounts` instead of scanning the onchain registry
- **Resumable ingestion**, the indexer records its checkpoint watermark, so it picks up where it left off after restarts without re-processing old checkpoints
- **Reactive cleanup**, when Walrus returns 404 for an expired blob during recall, the relayer deletes the corresponding `vector_entries` rows automatically

## How does similarity search work?

Recall queries use pgvector's cosine distance operator (`<=>`) against the HNSW index:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/indexer/database-sync.md" target="_blank" className="code-source-link">Source: indexer/database-sync.md</a>

```sql
SELECT blob_id, (embedding <=> $1)::float8 AS distance
FROM vector_entries
WHERE owner = $2 AND namespace = $3
ORDER BY embedding <=> $1
LIMIT $4
```

The HNSW index provides approximate nearest neighbor search, which is fast enough for interactive recall even with large numbers of stored memories.

## Recall limits and distance cutoffs

The relayer fills `$4` from the request `limit`. The limit defaults to `10`, and the relayer caps it with `body.limit.min(100)` so a request cannot scan the whole table. The relayer applies no relevance threshold, so the query returns the closest matches even when they are weak. To drop weak matches, pass `maxDistance` to the SDK `recall` call. The SDK then removes results where `distance >= maxDistance` on the client side.

## Where migrations live

No migrations table and no manual `sqlx migrate` step exist. The SQL files live in `services/server/migrations`. `VectorDb::new()` in `services/server/src/storage/db.rs` lists each file explicitly and embeds it through `include_str!`. Every listed file re-runs in order on every server boot against `DATABASE_URL`, so restarting the server reapplies them. Because each statement is idempotent and uses `IF NOT EXISTS`, `IF EXISTS`, or a guard query, reapplying a file leaves existing data unchanged. Any new migration file must follow the same pattern, because no migrations table records that a file already ran and the server reapplies the file on every boot. When a file fails, the server reports `Failed to run migration` with the file name.

## Where the indexer stores its checkpoint watermark

The indexer stores its checkpoint watermark in the `watermarks` table, in the same PostgreSQL database as the relayer. `sui-indexer-alt-framework` creates this table with its own migrations, tracked in `__diesel_schema_migrations`, so the relayer's migrations do not create it. The table holds 1 row per pipeline, `accounts_v1` and `account_owner_deactivations_v1`, keyed by the `pipeline` column. `checkpoint_hi_inclusive` holds the highest checkpoint whose rows the indexer has fully committed, and the indexer resumes at the next one. Each pipeline moves on its own, so the 2 rows can differ. Because `watermarks` lives in the same database, a whole-database `pg_dump` carries the indexer's position along with its rows.

## How reactive cleanup deletes rows

Reactive cleanup calls `delete_by_blob_id` in `services/server/src/storage/db.rs`. The delete matches `blob_id`, `owner`, and `namespace` together:

```sql
                DELETE FROM vector_entries
                WHERE blob_id = $1 AND owner = $2 AND namespace = $3
```

It removes every row for that blob within the caller's owner and namespace, and never touches rows in another namespace, even when the owner and `blob_id` are identical. The same statement inserts each removed row into `memory_tombstones`. Cleanup is best-effort: the relayer logs errors, including the `blob_id`, `owner`, and `namespace`, and does not return them to the caller.

## What is `sui-indexer-alt-framework`?

`sui-indexer-alt-framework` is a Rust library from the Sui repository at `https://github.com/MystenLabs/sui.git`. The indexer pins the library to a specific revision and compiles it in as a dependency. The Walrus Memory indexer is a standalone Rust service in `services/indexer` built on this framework. It reads whole checkpoints from a checkpoint store instead of the full node event API. It runs the `accounts_v1` and `account_owner_deactivations_v1` pipelines and records each pipeline's last fully committed checkpoint in the `watermarks` table.

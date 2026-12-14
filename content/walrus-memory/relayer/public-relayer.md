---
title: Managed Relayer
description: >-
  Use the Walrus Foundation-hosted managed relayer to get started with Walrus Memory without running infrastructure. Covers available endpoints, minimal SDK configuration, and the trust and availability trade-offs of the shared deployment.
keywords:
  - Walrus Memory
  - Walrus Memory
  - managed relayer
  - public relayer
  - hosted endpoint
  - getting started
goal:
  description: Configure the SDK to use the managed Walrus Memory relayer, understand which data it can access and what that means for trust, and decide when to switch to a self-hosted alternative.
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
  - "What is the Walrus Memory managed relayer URL?"
  - "How do I connect to the public Walrus Memory relayer?"
  - "What are the trade-offs of using the managed Walrus Memory relayer?"
answer: >-
  The Walrus Foundation hosts managed relayer endpoints for production (Mainnet) at relayer.memory.walrus.xyz and staging (Testnet) at relayer.dev.memwal.ai. The managed relayer provides the fastest integration path but involves trusting the hosted instance with plaintext on write and recall, sharing the deployment with other users, and accepting that the service carries no SLA guarantees.
---

A managed relayer is a simpler experience for teams that want to get started without running infrastructure. If a managed relayer endpoint is available for your environment, it gives you the fastest path to integration.

## Walrus Foundation hosted endpoints

| **Network** | **Relayer URL** |
|---|---|
| **Production** (Mainnet) | `https://relayer.memory.walrus.xyz` |
| **Staging** (Testnet) | `https://relayer.dev.memwal.ai` |

## Minimal config

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/public-relayer.md" target="_blank" className="code-source-link">Source: relayer/public-relayer.md</a>

```ts
import { MemWal } from "@mysten-incubation/memwal";

const memwal = MemWal.create({
  key: "<your-ed25519-private-key>",
  accountId: "<your-memwal-account-id>",
  serverUrl: "https://relayer.memory.walrus.xyz",
  namespace: "demo",
});
```

## What to know

- **Shared App ID:** All users of the managed relayer share the same Walrus Memory package ID. Your own `owner + namespace` (Memory Space) isolates your data, but all users share the underlying deployment.
- **Trust assumption:** The relayer receives your plaintext to embed it and encrypt it with Seal on every write, and decrypts it with Seal on every recall, so it sees your data in plaintext on both paths. By using the managed relayer, you're trusting the Walrus Foundation-hosted instance with that data. See [Trust and Security Model](/walrus-memory/fundamentals/architecture/data-flow-security-model) for details.
- **Availability:** The Walrus Foundation provides the managed relayer as a public good without SLA guarantees.

## Storage costs

The managed relayer covers WAL storage fees and SUI gas through its server wallets and configured gas sponsor. Account holders do not pay gas or WAL for these relayed writes. Account ownership does not determine which wallet pays for an upload. The shared service applies usage limits.

With a [self-hosted relayer](/walrus-memory/relayer/self-hosting), you fund the relayer deployment.

If you need full control over the trust boundary or your own dedicated instance, see [Self-Hosting](/walrus-memory/relayer/self-hosting).

## Where does encryption happen?

With the default `MemWal` client, the managed relayer receives your plaintext and performs the embedding and Seal encryption itself, server-side, before storing each item on Walrus; it also decrypts with Seal on every recall, so it sees your data in plaintext on both paths. You do not manage keys in this flow.

To keep plaintext on the client, use `MemWalManual` from `@mysten-incubation/memwal/manual`. The client generates embeddings and performs Seal encryption locally, and the relayer only receives encrypted payloads and precomputed vectors. See [MemWalManual](/walrus-memory/sdk/usage/memwal-manual) for the client-managed flow.

## Managed relayer usage limits

The relayer counts requests as weighted points. The relayer code ships with these default limits; a deployment, including the managed relayer, can set different values:

- **Per account:** 60 points per minute (burst) and 500 points per hour (sustained).
- **Per delegate key:** 30 points per minute. Requests made with a delegate key also count toward the account limits.
- **Storage quota:** 1 GB of storage per account.

A [self-hosted relayer](/walrus-memory/relayer/self-hosting) lets you set each of these limits through environment variables.

## How does the relayer weight requests?

Each call costs a fixed number of points against these limits:

- **Recall:** 1 point
- **Restore:** 3 points
- **Remember:** 5 points
- **Bulk remember:** 10 points for up to 20 facts in one request
- **Analyze:** 5 points, plus 1 point per extracted fact

To save several facts at once, use bulk remember. It costs 10 points for up to 20 facts, while each individual remember costs 5 points.

## What happens when you exceed a rate limit?

When a request exceeds a limit, the relayer rejects it with HTTP 429 instead of queuing it. The response carries a `Retry-After` header and a JSON body with these fields:

- `error`: `Rate limit exceeded`
- `layer`: the limit that denied the request
- `limit`: the limit value and its window, in weighted requests
- `retry_after_seconds`: how long to wait

Wait for the `Retry-After` header before you retry the refused call. A refusal from the hourly account limit asks for 300 seconds. If the rate limiter itself is unavailable, the relayer returns HTTP 503 with `retry_after_seconds` set to 30.

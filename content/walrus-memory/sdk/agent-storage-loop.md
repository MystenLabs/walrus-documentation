---
title: Agent Storage Loop
description: >-
  A full headless agent storage loop on Testnet: set up the SDK with no interactive steps, batch writes with Quilt, encrypt with Seal, confirm the write landed, then recall. Covers all four stages of the autonomous agent storage pattern.
keywords:
  - agent storage loop
  - headless agent
  - rememberBulk
  - Walrus Memory
  - Walrus Memory
  - batch writes
goal:
  description: "Implement a complete headless agent storage loop: initialize the SDK from env vars, batch-write a set of memories, poll until durability is confirmed, then run a recall to verify the stored content."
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
  - How do I build a headless agent storage loop with Walrus Memory?
  - How do I batch writes with rememberBulk in Walrus Memory?
  - How do I confirm a memory write landed before depending on it?
answer: >-
  The agent storage loop has four stages: set up the client from environment variables, batch many small writes using rememberBulkAndWait (up to 20 items per call backed by Walrus Quilt), confirm each write reached a durable done state, and recall the stored context by semantic similarity. Client-managed encryption through MemWalManual is available when the agent must hold its own keys.
---

An autonomous agent's complete storage loop on Testnet sets up the client with no interactive steps, batches many small writes, encrypts agent state, confirms each write landed before depending on it, then recalls. Every step uses the real SDK surface, so you can lift the final script straight into a server or agent runtime.

The loop has four stages:

1. **Set up** the client from environment variables, with no browser or prompt in the path.
2. **Write** many small state blobs in one batched call.
3. **Confirm** each write reached a durable `done` state before the agent acts on it.
4. **Recall** the stored context back into the agent.

## How to set up Walrus Memory in an agent runtime

An agent runtime has no human to click through a wallet or paste a key at a prompt. Generate the account ID and delegate key once at [dev.memwal.ai](https://dev.memwal.ai) for Testnet, store them as secrets, and load them from the environment at startup.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/agent-storage-loop.md" target="_blank" className="code-source-link">Source: sdk/agent-storage-loop.md</a>

```ts title="agent.ts"
import { MemWal } from "@mysten-incubation/memwal";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

const memwal = MemWal.create({
  key: requireEnv("MEMWAL_KEY"),
  accountId: requireEnv("MEMWAL_ACCOUNT_ID"),
  // Testnet relayer. Use https://relayer.memory.walrus.xyz for Mainnet.
  serverUrl: "https://relayer.dev.memwal.ai",
  namespace: "agent-state",
});

// Fail fast at boot if the relayer is unreachable or the key is rejected,
// rather than discovering it on the first write mid-run.
await memwal.health();
```

:::note
Read every credential from the environment. Never hardcode an account ID copied from docs or another project: recall scopes results per **account plus namespace**, so a shared ID puts your agent's memories in a space other readers can see.
:::

The `MemWal.create` config takes four fields:

| Property | Type | Required | Description |
| --- | --- | --- | --- |
| `key` | `string` | Yes | Ed25519 delegate private key in hex |
| `accountId` | `string` | Yes | MemWalAccount object ID on Sui |
| `serverUrl` | `string` | No | Relayer URL for your network |
| `namespace` | `string` | No | Default namespace, falls back to `"default"` |

## How to batch many small writes with Quilt

Agents tend to produce many small state blobs: observations, intermediate results, per-step notes. Writing them one at a time means a separate round trip and Sui transaction set for each. The SDK batches them instead, backed by Walrus Quilt.

`rememberBulk` accepts up to 20 items per call. The relayer embeds and Seal-encrypts every item concurrently and uploads them to Walrus in parallel, so the whole batch shares far fewer Sui transactions than writing each item on its own would. For an agent writing dozens of small memories a minute, that is the difference between a workable cost profile and an unworkable one.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/agent-storage-loop.md" target="_blank" className="code-source-link">Source: sdk/agent-storage-loop.md</a>

```ts
const items = [
  { text: "Observed: user prefers concise summaries." },
  { text: "Step 1 result: parsed 42 records, 3 flagged." },
  { text: "Hypothesis: the spike correlates with the Tuesday deploy." },
];

// Fire the batch and wait for every item to finish.
const result = await memwal.rememberBulkAndWait(items);
```

:::note
Keep each batch at 20 items or fewer. If you have more, chunk the array and call `rememberBulkAndWait` per chunk. To fan out without blocking, use `rememberBulkAsync` and collect the returned `job_ids` to confirm later.
:::

## How to encrypt agent state

All blobs on Walrus are public, so you must encrypt private agent state. There are two models, and which one you want depends on who should hold the keys.

1. **Relayer-managed encryption (default):** With the standard `MemWal` client used above, the relayer encrypts every item with Seal before it reaches Walrus. You do not manage keys, and this is the right default for most agents.

2. **Client-managed encryption:** When the agent must hold its own keys and never delegate decryption to the relayer, use the manual entry point. `MemWalManual` performs Seal encryption client-side, so plaintext never leaves the agent process.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/agent-storage-loop.md" target="_blank" className="code-source-link">Source: sdk/agent-storage-loop.md</a>

```ts
import { MemWalManual } from "@mysten-incubation/memwal/manual";

const manual = MemWalManual.create({
  key: requireEnv("MEMWAL_KEY"),
  accountId: requireEnv("MEMWAL_ACCOUNT_ID"),
  packageId: requireEnv("MEMWAL_PACKAGE_ID"),
  registryId: requireEnv("MEMWAL_REGISTRY_ID"),
  serverUrl: "https://relayer.dev.memwal.ai",
  // The agent signs SEAL and Walrus operations with its own Sui key, no wallet popup.
  suiPrivateKey: requireEnv("SUI_PRIVATE_KEY"),
  embeddingApiKey: requireEnv("OPENAI_API_KEY"),
  suiNetwork: "testnet",
  namespace: "agent-state",
});

// Encrypts locally, then relays the ciphertext. The relayer never sees plaintext.
await manual.rememberManual("Private: internal risk score for account 0xabc is 0.82.");
```

:::warning
Client-managed encryption means the agent is responsible for its key material. If you lose the delegate key, you cannot recover the encrypted memories. Treat the key as you would any production secret, and rotate it through the dashboard if it might have leaked.
:::

For the full client-managed flow, including local embeddings and recall, see [MemWalManual](/walrus-memory/sdk/usage/memwal-manual).

## How to confirm a write before depending on it

An autonomous agent should not act on a memory it only believes it wrote. Before the agent reads state back or makes a decision that assumes the write persisted, confirm that the write reached a durable state.

The `*AndWait` helpers already block until the relayer reports each job `done`, which is the signal that the relayer embedded, encrypted, and uploaded the memory to Walrus. When you need to write without blocking and confirm later, capture the job IDs and wait on them explicitly:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/agent-storage-loop.md" target="_blank" className="code-source-link">Source: sdk/agent-storage-loop.md</a>

```ts
const accepted = await memwal.rememberBulkAsync(items);

// ... agent does other work ...

// Block until every job reaches `done` before relying on the memories.
const settled = await memwal.waitForRememberJobs(accepted.job_ids);
const failed = settled.results.filter((r) => r.status !== "done");
if (failed.length > 0) {
  throw new Error(`${failed.length} memories did not persist; do not proceed.`);
}
```

:::note
A dedicated `verify()` helper that reconstructs a memory from its onchain blob object is on the roadmap. Until it ships, a job reaching `done` is the durability signal to gate on, and the memory's Walrus blob object on Sui is the onchain record of the write.
:::

## How to recall the stored context

After you confirm the writes, recall pulls the relevant memories back by semantic similarity. The relayer verifies the request, embeds the query, searches, downloads from Walrus, decrypts, and returns plaintext.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/agent-storage-loop.md" target="_blank" className="code-source-link">Source: sdk/agent-storage-loop.md</a>

```ts
const recalled = await memwal.recall({
  query: "What do we know about the Tuesday spike?",
  limit: 5,
});

for (const memory of recalled.results) {
  console.log(memory.distance.toFixed(3), memory.text);
}
```

Recall uses the client's namespace by default. Pass `namespace` to read from a different one, and `limit` to cap how many memories return.

## What does the full loop look like?

Putting the four stages together, here is a complete headless agent that runs end to end on Testnet:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/agent-storage-loop.md" target="_blank" className="code-source-link">Source: sdk/agent-storage-loop.md</a>

```ts title="agent.ts"
import { MemWal } from "@mysten-incubation/memwal";

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

async function main() {
  // 1. Set up from the environment, no interactive steps.
  const memwal = MemWal.create({
    key: requireEnv("MEMWAL_KEY"),
    accountId: requireEnv("MEMWAL_ACCOUNT_ID"),
    serverUrl: "https://relayer.dev.memwal.ai",
    namespace: "agent-state",
  });
  await memwal.health();

  // 2. Batch many small state blobs in one call.
  const items = [
    { text: "Observed: user prefers concise summaries." },
    { text: "Step 1 result: parsed 42 records, 3 flagged." },
    { text: "Hypothesis: the spike correlates with the Tuesday deploy." },
  ];

  // 3. Write and confirm every item reached `done` before continuing.
  const settled = await memwal.rememberBulkAndWait(items);
  const failed = settled.results.filter((r) => r.status !== "done");
  if (failed.length > 0) {
    throw new Error(`${failed.length} memories did not persist; aborting.`);
  }

  // 4. Recall the stored context.
  const recalled = await memwal.recall({
    query: "What do we know about the Tuesday spike?",
    limit: 5,
  });
  for (const memory of recalled.results) {
    console.log(memory.distance.toFixed(3), memory.text);
  }
}

main().catch((err) => {
  console.error("Agent storage loop failed:", err);
  process.exit(1);
});
```

## Next steps

- [Walrus Memory client](/walrus-memory/sdk/usage/memwal): full method signatures for the default client
- [MemWalManual](/walrus-memory/sdk/usage/memwal-manual): the client-managed encryption flow
- [Public relayer](/walrus-memory/relayer/public-relayer): managed Mainnet and Testnet relayer endpoints
- [API Reference](/walrus-memory/sdk/api-reference): every config field and return type

## What does `rememberBulkAsync` return?

`rememberBulkAsync` resolves to an object, not a bare array. The job identifiers are in its `job_ids` property, which is why the example reads `accepted.job_ids`:

```ts
{
  job_ids: string[];
  total: number;
  status: string; // Usually "running"
}
```

`job_ids` holds one ID per submitted item. If the relayer returns a different count, `rememberBulkAsync` throws instead of returning a partial list.

## How to handle a slow or unreachable relayer

`waitForRememberJobs` and `rememberBulkAndWait` retry transient polling failures, including rate limits, within their timeout budget. The first poll is immediate, and the delay grows toward 5 s. The default budget is 120 s, which you can change through `timeoutMs`. An item still unsettled at the deadline comes back with status `timeout` and an `error` message. A timeout does not cancel the write or prove it failed, so keep the job ID and check it again rather than resubmitting.

If every status read for the batch is rate-limited, the call throws `MemWalRateLimitedError`. The SDK retries polling only, not submissions. To retry a submission yourself, resend the unchanged batch: `rememberBulkAsync` sends an idempotency key derived from the batch, so a retry inside that window returns the same jobs instead of storing the batch again.

## Bulk write result shape

`rememberBulkAndWait` resolves to a `RememberBulkResult`, the same shape that `waitForRememberJobs` returns. The object has these fields:

- `results`: One entry per item, in input order.
- `total`: The number of jobs.
- `succeeded`: The number of jobs that reached `done`.
- `failed`: The number of jobs that did not reach `done`.

Each entry in `results` carries `id` (the job ID), `blob_id`, `status`, `namespace`, and an `error` message when the job fails. Read `blob_id` only from entries whose `status` is `done`.

## What does `health()` check?

`health()` is an unauthenticated liveness and version check that returns the relayer's `status` and `version`. It confirms that the relayer is reachable, but it does not validate your delegate key or account ID. A bad key or account ID surfaces on the first authenticated call, such as `remember` or `recall`. To validate credentials at boot, make a cheap authenticated call, for example a `recall` with a trivial query, and handle its error.

## Retry bulk writes without duplicates

From SDK version 0.1.9, `rememberBulkAsync` and `rememberBulkAndWait` send an automatic idempotency key. The SDK derives the key from the ordered batch's text and resolved namespaces, plus a fixed 30-minute time bucket. When the key matches, the relayer returns the existing jobs instead of creating another paid write. In version 0.1.8, bulk methods send no key.

The bucket is not a rolling 30-minute window: 2 attempts a few seconds apart can cross its boundary. If your agent changes the order, content, or namespaces of a batch between retries, the automatic key changes and the relayer treats the batch as a new write. For retries that can cross a bucket boundary or a process restart, persist one key with the batch, keep the items in the same order, and pass the key as `idempotencyKey` on every attempt. Reusing an explicit key for different text returns a conflict instead of overwriting a memory.

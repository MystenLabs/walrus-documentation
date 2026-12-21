---
title: Cloudflare Workers
description: >-
  Run Walrus Memory on the Cloudflare Workers edge runtime. Covers the required nodejs_compat flag, bundle size considerations, and a crash-isolation pattern using dynamic imports for graceful degradation.
keywords:
  - Cloudflare Workers
  - Walrus Memory
  - edge runtime
  - nodejs_compat
  - bundle size
  - Walrus Memory
goal:
  description: Configure the Walrus Memory SDK to run inside a Cloudflare Worker, apply the crash-isolation patterns needed for edge execution, and verify memory operations work within Workers' constraints.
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
  - How do I use Walrus Memory with Cloudflare Workers?
  - What configuration is needed to run Walrus Memory on Cloudflare Workers?
  - How large is the Walrus Memory bundle on Cloudflare Workers?
answer: >-
  Walrus Memory runs on Cloudflare Workers but requires the nodejs_compat compatibility flag in wrangler.toml for Node.js crypto support. The default Walrus Memory client bundles to roughly 1.2 MB raw (225 KB gzipped). Use a dynamic import pattern for crash isolation so the Worker keeps serving even if the memory layer is unavailable.
---

Walrus Memory runs on the [Cloudflare Workers](https://developers.cloudflare.com/workers/) runtime, but the edge environment differs from Node.js in a few ways that affect bundling and reliability. The configuration and patterns below make it work cleanly.

## What configuration does Walrus Memory need on Workers?

The SDK relies on the Node.js `crypto` built-in, and `@mysten/seal` and `@mysten/sui` pull in more Node APIs. Enable the Node.js compatibility flag in your `wrangler.toml`:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/cloudflare-workers.md" target="_blank" className="code-source-link">Source: sdk/cloudflare-workers.md</a>

```toml title="wrangler.toml"
compatibility_flags = ["nodejs_compat"]
```

Without `nodejs_compat` the build fails outright: `wrangler deploy` stops with `Could not resolve "crypto"` because the SDK calls `await import("crypto")` internally. Adding the flag resolves it.

## How large is the Walrus Memory bundle?

Even the default `MemWal` client requires `@mysten/seal` and `@mysten/sui` as peer dependencies (it builds a Seal session key on the client to authenticate each request), so it pulls in a sizeable dependency graph. A Worker bundling just the default client totals roughly **1.2 MB raw (around 225 KB gzipped)**, measured with `wrangler deploy --dry-run` against `@mysten/sui` 2.x. That is comfortably within the Workers size limit, but worth knowing:

- A single incompatible peer version can break the build for the **entire** Worker, not just the memory feature. Pin your `@mysten/*` versions and treat the memory dependency as a unit.
- The default `@mysten-incubation/memwal` entry point is the lightest to bundle. The relayer handles embeddings and Walrus storage server-side, so the client only needs `@mysten/seal` and `@mysten/sui` (both required peers). The `@mysten-incubation/memwal/manual` entry point additionally pulls in `@mysten/walrus` and client-side encryption and upload, adding more to the bundle. Prefer the default entry point on Workers unless you specifically need the manual flow.

## How to isolate crashes with a dynamic import

To keep a Walrus Memory bundling or runtime issue from taking down the rest of your agent, load it behind a defensive dynamic import and feature-flag it off when config is missing or the client fails to come up. This way the app keeps serving requests even if memory is unavailable for a cycle:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/sdk/cloudflare-workers.md" target="_blank" className="code-source-link">Source: sdk/cloudflare-workers.md</a>

```ts
let memwal: any = null;

try {
  const mod = await import("@mysten-incubation/memwal");
  memwal = mod.MemWal.create({ key, accountId, serverUrl, namespace });
  await memwal.health();
} catch (e) {
  console.log("MemWal unavailable, degrading gracefully:", e);
  memwal = null; // app keeps running without memory this cycle
}
```

Guard your read and write paths on `memwal` being non-null, and the rest of the Worker stays healthy regardless of the memory layer's state.

:::note
The dynamic `import()` also keeps the heavy dependency graph out of your Worker's cold-start critical path until memory is actually needed.
:::

## Verify memory operations in a Worker

A successful `memwal.health()` call resolves with a response that includes `status` and `version` fields. A failed call throws, so the `catch` branch of the defensive import handles it.

A passing health check only shows that the relayer is reachable. To confirm that memory operations work end to end from your Worker, store a memory, wait for the remember job, and then recall it:

```ts
const job = await memwal.remember("User prefers dark mode and works in TypeScript.");
await memwal.waitForRememberJob(job.job_id);

const result = await memwal.recall({ query: "What do we know about this user?" });
console.log(result.results);
```

If `result.results` contains the stored text, the full path works inside the Workers runtime. This path covers the Seal session the client builds on `recall()`. To keep test data separate from real memories, run the check in a dedicated namespace.

## How long does `waitForRememberJob` wait?

`waitForRememberJob` blocks the calling request while it polls the relayer for the job status. It makes the first poll immediately, then backs off with jitter around 1.5 s, growing toward 5 s. The default budget is 60 s. Completion time depends on the relayer's upload queue. Under upload congestion, a job can stay `running` for up to about 25 minutes while the relayer retries.

When the budget runs out, the call throws `MemWalRememberJobTimeoutError` (`name: "MemWalRememberJobTimeout"`, `status: 504`) with `lastStatus` and `serverError`. A wait timeout does not cancel the write or prove it failed. In a request handler, you can persist `job.job_id` and check it again later instead of blocking until the job finishes.

## How to resume a remember job in a later request

A later request can resume the job from its stored ID. Call `getRememberStatus` for a single status read, or call `waitForRememberJob` with the same job ID to keep waiting within that request's budget.

Status reads use the delegate-key request budget, so space out checks instead of polling repeatedly. On a `429`, respect the server's retry delay, exposed as `retryAfterSeconds` when available. While the job is still running, do not send the text again under a new idempotency key, because that stores it twice.

## Rate limits on status reads

A delegate key is the Ed25519 key your client signs requests with. The relayer rate-limits requests in layers. The first layer counts requests per delegate key. The second layer counts burst requests per account. When the account layer denies a request, the relayer rolls back the entries it recorded for the delegate key, so that denial does not spend the delegate key's budget. Status reads count against the delegate-key layer, so frequent polling from a Worker can exhaust it without making the upload finish sooner.

## Read a remember job's status

`getRememberStatus(jobId)` makes a single status read and resolves with a `RememberJobStatus` object. The object includes `job_id` and `status`. A completed job (`status: "done"`) also carries `owner`, `namespace`, and `blob_id`. An unknown job ID resolves with `status: "not_found"`, while `waitForRememberJob` throws `MemWalRememberJobNotFoundError` for the same case. Because it makes one read, `getRememberStatus` suits a later request that only needs to check the current state without waiting.

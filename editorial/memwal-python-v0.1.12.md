---
title: "Walrus Memory Python SDK v0.1.12"
description: >-
  Changes the default `server_url` to the Walrus Memory relayer, adds `get_remember_status`, and
  makes remember-job waits more reliable.
keywords: ["memwal-python", "release notes", "changelog"]
---

**October 21, 2026**

The default `server_url` is now `https://relayer.memory.walrus.xyz`, matching the TypeScript SDK,
and `env="local"` still selects `http://127.0.0.1:8000`. `MemWal` and `MemWalSync` add
`get_remember_status(job_id)`, which returns a `RememberJobStatus`. `RecallMemory` and
`RecallManualHit` include `created_at` and `score`, and `RecallParams` accepts `scoring_weights` and
`sort`. `remember` derives an idempotency key from the namespace and text within a 30-minute window,
so a retry in that window reuses the job unless you pass your own `idempotency_key`.

Remember-job waits poll with backoff up to 5 seconds, retry transport errors, and stop at your
deadline. When every status poll is rate limited, `wait_for_remember_jobs` raises
`MemWalRateLimited`. `MemWalRememberJobTimeout` carries `last_status`, `server_error`, and
`last_refusal`, and a job the bulk status response omits stays pending instead of timing out.

The client rejects whitespace-only text and job IDs outside `[A-Za-z0-9_-]+` before sending a
request, and `normalize_private_key` accepts an uppercase `0X` prefix. A 401 `AUTH_REJECTED` error
explains that a wallet address isn't a Walrus Memory account ID. Middleware skips recall and
auto-save on tool-execution steps, and `flush()` raises when a background save failed.

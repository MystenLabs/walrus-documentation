---
title: "Walrus Memory Python SDK v0.1.7"
description: >-
  Adds deterministic mock clients for credential-free tests and idempotency keys that collapse
  retries onto 1 paid remember job.
keywords: ["memwal-python", "release notes", "changelog"]
---

**August 14, 2026**

`MemWalMock` and `MemWalMockSync` are deterministic async and sync mock clients, so you can test
code that uses the SDK without credentials. `remember`, `remember_async`, and `remember_and_wait`
send an idempotency key, so a retried call collapses onto the same paid remember job instead of
starting another. Pass `idempotency_key` to set the key yourself.

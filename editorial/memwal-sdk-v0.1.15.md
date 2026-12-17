---
title: "Walrus Memory TypeScript SDK v0.1.15"
description: >-
  Walrus Memory SDK 0.1.15 bounds `SessionKey.create` to `preflightTimeoutMs` with transport
  fallback and adds `source_capped` to `RestoreResult`.
keywords: ["memwal-sdk", "release notes", "changelog"]
---

**December 3, 2026**

`SessionKey.create` during Seal session construction is now bounded by `preflightTimeoutMs`. It
fails with a classified `MemWalRequestTimeout` (504, phase `"preflight SessionKey.create"`). The
deadline applies per transport candidate, so a stalled preferred gRPC client falls back to
network-derived GraphQL within the remaining budget. Any advertised `suiRpcUrl` JSON-RPC endpoint
remains available for `suiTransport: "jsonrpc"`, for networks without a public GraphQL host such as
localnet and devnet, and as a final fallback.

`RestoreResult` adds `source_capped`, which defaults to `false` with older relayers. Raising `limit`
reveals more blobs only when `source_capped` is true and `limit` is below 20. `MemWalMock.recall()`
now preserves the pre-filter `total`, matching live relayer behavior.

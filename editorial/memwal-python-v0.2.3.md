---
title: "Walrus Memory Python SDK v0.2.3"
description: >-
  Adds a `degraded` flag to recall results and an `on_dropped` option that raises
  `MemWalRecallAllDropped` when every match is dropped.
keywords: ["memwal-python", "release notes", "changelog"]
---

**November 9, 2026**

`RecallResult` adds `degraded`, which is `True` when the SDK drops 1 or more vector matches because
the Walrus blob download or Seal decryption failed. When every match is dropped, `recall()` returns
`results=[]` with `degraded=True` and `dropped_count` set.

`recall()` and `RecallParams` accept `on_dropped`, either `"ignore"`, the default, or `"throw"`,
across `MemWal`, `MemWalSync`, `MemWalMock`, and `MemWalMockSync`. With `on_dropped="throw"`,
`recall()` raises `MemWalRecallAllDropped` when every match is dropped. The error has the code
`RECALL_ALL_DROPPED` and exposes `total`, `dropped_count`, and `namespace`.

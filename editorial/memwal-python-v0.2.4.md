---
title: "Walrus Memory Python SDK v0.2.4"
description: >-
  Adds `source_capped` to `RestoreResult` and clears pending remember keys after terminal job
  failures.
keywords: ["memwal-python", "release notes", "changelog"]
---

**December 3, 2026**

`RestoreResult` adds `source_capped`, which defaults to `False` with older relayers. Raising `limit`
reveals more blobs only when `source_capped` is true and `limit` is below 20. `remember_and_wait`
now clears its pending remember key when a job fails with `MemWalRememberJobFailed` or
`MemWalRememberJobNotFound`, and keeps the key across polling timeouts.

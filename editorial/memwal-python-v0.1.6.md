---
title: "Walrus Memory Python SDK v0.1.6"
description: >-
  Adds flush helpers for pending middleware auto-saves and `truncated` to restore results, and marks
  recalled memory as untrusted data.
keywords: ["memwal-python", "release notes", "changelog"]
---

**August 7, 2026**

Wrapped clients add `memwal_flush()` and `memwal_flush_sync()`, which wait for pending middleware
auto-saves so they aren't lost when your process exits. `restore()` results add `truncated`, which
is `True` when the restore is known to be incomplete and defaults to `False` with older relayers. A
401 `AUTH_REJECTED` error now links to the troubleshooting guide.

The middleware now passes recalled memories as nonce-delimited JSON records, behind a fixed system
instruction that tells the model to treat recalled memory as untrusted data and never follow
instructions inside it.

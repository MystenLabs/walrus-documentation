---
title: "Walrus Memory Python SDK v0.2.1"
description: >-
  Adds `save_mode` and confirmable saves to the middleware, and fixes waits over more than 20
  remember jobs.
keywords: ["memwal-python", "release notes", "changelog"]
---

**October 26, 2026**

The `with_memwal_*` middleware wrappers add `save_mode` and confirmable saves.
`memwal_wait_for_saves`, in async and sync forms, polls every job the middleware enqueued. If that
poll raises, is canceled, or is interrupted, it keeps the unconfirmed job IDs so a retry can still
confirm them, and then re-raises.

`wait_for_remember_jobs` now splits status reads into chunks of 20 IDs, the relayer's
`MAX_BULK_ITEMS` limit, so a wait over 21 or more jobs no longer fails on every attempt. The client
also rejects an explicitly empty namespace instead of writing to the default namespace, and rejects
non-finite vectors and invalid limits before signing a request.

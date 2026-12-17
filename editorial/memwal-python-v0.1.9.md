---
title: "Walrus Memory Python SDK v0.1.9"
description: >-
  Reports relayer credential-verification outages as retryable, validates `remember_bulk_async`
  input, and warns on plaintext HTTP to remote hosts.
keywords: ["memwal-python", "release notes", "changelog"]
---

**September 9, 2026**

The SDK now reports an HTTP 503 with `x-auth-error: AUTH_UPSTREAM_UNAVAILABLE` as a retryable
credential-verification outage instead of a sign-in failure. Other 503 responses keep the generic
sanitized body. `remember_bulk_async` rejects an empty `items` list before the request, and raises
when the relayer returns a `job_ids` list whose length doesn't match the batch.

The client logs a warning when `server_url` uses plaintext `http://` with a remote host, matching
the TypeScript SDK. `localhost`, `127.0.0.1`, `::1`, and `*.localhost` are exempt, and the warning
logs only the scheme, host, and port. The restore `truncated` documentation now describes the flag
as retryable.

---
title: "Walrus Memory Python SDK v0.1.8"
description: >-
  Adds `dropped_count` to recall results, `MemWalClockDriftError`, and the `dev` relayer preset, and
  fixes `remember_manual` and `hex_to_bytes`.
keywords: ["memwal-python", "release notes", "changelog"]
---

**August 26, 2026**

`recall()` results include `dropped_count` when the relayer omits matches that failed to download or
decrypt, and `health()` reports `write_ready` when the relayer reports write-path sidecar liveness.
A request whose signed timestamp falls outside the relayer's clock-drift window now raises
`MemWalClockDriftError`, a `MemWalError` subclass that tells you to synchronize the client clock,
instead of a bare 401. `ENV_PRESETS` adds `dev` for `https://relayer.dev.memwal.ai`.

`remember_manual` sends `encrypted_data`, the base64 Seal ciphertext, instead of a pre-uploaded
`blob_id`, matching `POST /api/remember/manual`. `hex_to_bytes` rejects empty, odd-length,
whitespace, and non-hex input instead of decoding a different key. HTTP and remember-job error
messages no longer expose `localhost` or `127.0.0.1` URLs.

---
title: "Walrus Memory Python SDK v0.1.5"
description: >-
  Points the `prod` and `staging` relayer presets at the Walrus Memory domains and drops the `dev`
  preset.
keywords: ["memwal-python", "release notes", "changelog"]
---

**July 31, 2026**

The `env` relayer presets move to the Walrus Memory domains. `prod` resolves to
`https://relayer.memory.walrus.xyz`, and `staging` resolves to
`https://relayer-staging.memory.walrus.xyz`. The SDK drops the `dev` preset, so `env="dev"` now
raises `ValueError`. `local` still resolves to `http://127.0.0.1:8000`, and an explicit `server_url`
still takes precedence over `env`.

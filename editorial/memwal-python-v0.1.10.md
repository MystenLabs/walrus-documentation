---
title: "Walrus Memory Python SDK v0.1.10"
description: >-
  Adds `failed` to `restore()` results to count permanent decryption and UTF-8 decoding failures.
keywords: ["memwal-python", "release notes", "changelog"]
---

**September 15, 2026**

`restore()` results include `failed`, which counts memories that permanently failed decryption or
UTF-8 decoding. The SDK used to fold those failures into `skipped` or drop them silently. `failed`
defaults to `0`.

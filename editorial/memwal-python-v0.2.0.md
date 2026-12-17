---
title: "Walrus Memory Python SDK v0.2.0"
description: >-
  Requires Python 3.11 or later and raises the minimum certifi and AnyIO versions for TLS trust
  fixes.
keywords: ["memwal-python", "release notes", "changelog"]
---

**October 23, 2026**

The SDK now requires Python 3.11 or later, because Python 3.9 and 3.10 have reached end of life.
Recreate existing virtual environments on a supported, patched interpreter before you upgrade.

The SDK also requires certifi 2026.10.19 or later, which removes trust in the compromised emSign
certificate chain, and AnyIO 4.14.2 or later for its TLS hostname fix. Update pip to 26.2.2 or later
separately, because the SDK can't replace pip's vendored trust store.

---
title: "Walrus Memory Python SDK v0.1.11"
description: "Adds `list_namespaces()` so an agent can discover the namespaces that hold memories."
keywords: ["memwal-python", "release notes", "changelog"]
---

**September 22, 2026**

`list_namespaces(cursor=None, limit=None)` lists the namespaces that hold memories, with each one's
name, `memory_count`, `storage_used`, and `updated_at`, so an agent can discover namespaces instead
of guessing them. It returns metadata only and decrypts nothing. Paginate while `has_more` is true.
`MemWalSync`, `MemWalMock`, and `MemWalMockSync` support it too.

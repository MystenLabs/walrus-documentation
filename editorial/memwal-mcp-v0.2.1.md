---
title: "Walrus Memory MCP v0.2.1"
description: >-
  Walrus Memory MCP 0.2.1 improves login diagnostics for remote, container, and headless setups and
  clarifies `memwal_restore` limit behavior.
keywords: ["memwal-mcp", "release notes", "changelog"]
---

**December 3, 2026**

The `memwal_login` prompts and `url_not_ready` fallbacks now give clearer diagnostics on remote
hosts, in containers, and for headless bots. They generate copy-credentials instructions for your
environment, using `--dev`, `--local`, `--relayer`, or `--web-url`, so you don't open loopback links
that another device can't reach.

The cold-start `memwal_restore` tool description now explains when raising `limit` helps. A higher
`limit` lets restore see more blobs only when `source_capped=true` and `limit < 20`. When
`source_capped=true` and `truncated=false`, retrying can't reach blobs past the owner-wide candidate
cap.

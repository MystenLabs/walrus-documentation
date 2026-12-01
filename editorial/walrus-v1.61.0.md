---
title: "Walrus v1.61.0"
description: >-
  Fixes a garbage collection race that could drop blob registrations and a storage node hang during
  shutdown or self-restart.
keywords: ["walrus", "release notes", "changelog", "testnet"]
---

**Testnet** | November 18, 2026

This release fixes a race in storage node garbage collection. Previously, a blob registration or
invalidation that arrived while the node was deleting that blob's expired data could be dropped.

It also fixes a hang on shutdown or self-restart. A node no longer hangs when it shuts down or
restarts itself while the background consistency check is running. One example is a restart after a
TLS certificate renewal. The consistency check now stops when the node shuts down.

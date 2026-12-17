---
title: "Walrus v1.62.0"
description: >-
  Fixes event blob certification for new storage nodes and adds an optional config to include
  invalidated blob IDs in blob info snapshots.
keywords: ["walrus", "release notes", "changelog", "testnet"]
---

**Testnet** | December 12, 2026

This release fixes a storage node issue where the event blob writer of a new node could start at the
wrong position and never get its event blobs certified. At startup, the node now retries reading the
latest certified event blob. If that fails, it logs a warning and builds its first event blob
correctly.

The release also adds the `blob_info_snapshot.include_invalid_blobs_from_epoch` config option. Blob
info snapshots written at boundaries from that epoch on include the invalidated blob IDs, using
snapshot format version 2. The option is unset by default, so snapshots are unchanged and no
operator action is required.

---
title: "Walrus Memory OpenClaw v0.0.10"
description: >-
  Automatic capture now skips turns that contain opt-out directives or secrets, such as API keys,
  private keys, and seed phrases.
keywords: ["memwal-openclaw", "release notes", "changelog"]
---

**December 3, 2026**

Automatic capture skips user turns with conversational opt-out directives, such as
`do not remember`, `don't save`, `off the record`, `forget this`, `[no-save]`, or `#nosave`. Capture
also skips the assistant replies that follow an opted-out or secret-bearing turn until the next
normal user turn, including across intermediate `tool_result` blocks. Suppression doesn't carry over
to later turns that restate a secret without matching a secret pattern. Phrase matching is
best-effort, so use `[no-save]` or `#nosave` when you need a reliable marker.

Capture also excludes turns that contain inline credentials, vendor API keys, PEM private keys,
labeled 64-hex keys, seed phrases, or `key=value` and `key: value` secret assignments. Ordinary
developer prose that mentions keys or logging is still captured.

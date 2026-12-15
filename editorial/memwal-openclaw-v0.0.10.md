---
title: "Walrus Memory OpenClaw v0.0.10"
description: >-
  Automatic capture now skips turns that contain opt-out directives or secrets, such as API keys,
  private keys, and seed phrases.
keywords: ["memwal-openclaw", "release notes", "changelog"]
---

**December 3, 2026**

Automatic capture skips user turns with conversational opt-out directives, such as `do not
remember`, `off the record`, `forget this`, `[no-save]`, or `#nosave`. Assistant replies that follow
an opted-out or secret-bearing turn are also suppressed until the next normal user turn, including
across intermediate `tool_result` blocks. Phrase matching is best-effort, so use `[no-save]` or
`#nosave` when you need a reliable marker.

Turns that contain inline credentials, vendor API keys, PEM private keys, labelled 64-hex keys, seed
phrases, or `key=value` and `key: value` secret assignments are excluded from capture. Ordinary
developer prose that mentions keys or logging is still captured.

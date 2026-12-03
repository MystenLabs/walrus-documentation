---
title: "Walrus Console v0.3.0"
description: >-
  Walrus Console 0.3.0 requires `members` on API key create reserves, speeds up key revocation, and
  adds gated nested folder support.
keywords: ["console", "release notes", "changelog"]
---

**November 30, 2026**

API key create reserves now require `members`, so the server no longer chooses their recipients.
Revoking a key moves it to `revoking` immediately, which frees its slot while unshares drain, and
the key list offers Resume revoke. Both file list routes accept an optional `status=active` query
parameter. Console now asks for your account email as the last onboarding step and offers a Remind
me later option.

Nested folders are available behind the `nested_folders_enabled` gate. This includes subfolder
routes, `folderId` for listing, uploading, and moving files, `recursive` subtree listing, a folder
tree, and subfolder search. Fixes cover folder sizes after uploads, the upload dock closing early,
and rename validation. This release also includes security strengthening.

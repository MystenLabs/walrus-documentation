---
title: "Delete old memories"
description: >-
  Review and permanently delete memories from your Walrus Memory account using
  the dashboard's Delete pre-migration memories panel, including preview, selection, and verification.
keywords:
  - Walrus Memory
  - Walrus Memory
  - delete memories
  - dashboard
  - memory management
goal:
  description: Use the memory.walrus.xyz dashboard to preview and select stale memories, permanently delete them, and verify they no longer appear in recall results.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 300
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - "How do I delete old memories from Walrus Memory?"
  - "Can I preview memories before deleting them in Walrus Memory?"
  - "How do I verify that memories were deleted in Walrus Memory?"
answer: >-
  Connect your wallet to the Walrus Memory dashboard, navigate to the Delete pre-migration memories panel,
  preview individual memories, select them using checkboxes, and delete them. Deletion is
  permanent and you cannot undo it. Verify by checking the Deleted count and state in the panel.
---

To delete old memories from Walrus Memory, connect your wallet to the
[Walrus Memory dashboard](https://memory.walrus.xyz), open the **Delete pre-migration memories** panel,
preview and select the memories you want to remove, and delete them. Deletion is permanent.
To verify it, check the **Deleted** count in the panel.

The panel lists only memories written before the Walrus Memory security migration.

:::warning
Deleting a memory is permanent and you cannot undo it. Preview your memories before you
  delete them.
:::

## Before you begin

Connect the wallet that owns the memories you want to review. After you connect, the
dashboard opens at `/dashboard`.

## How to open the Delete pre-migration memories panel

On the dashboard, scroll down to the **Delete pre-migration memories** panel and click
**Load my memories**. The panel shows how many
memories your wallet has stored and their current status:

- **Stored**: memories that you can delete.
- **In progress**: memories that you have selected for deletion and that Walrus Memory is
  in the process of deleting.
- **Deleted**: memories that Walrus Memory has removed.

Each memory appears as a row with these columns:

| Column | Description |
| --- | --- |
| Select | Checkbox that you use to choose the memory for deletion. |
| Blob | The blob ID of the stored memory. |
| Object | The onchain object ID. |
| Created | The date you stored the memory. |
| State | The memory state, for example `deletable` (recommended). |
| Preview | Opens a preview of the memory content. |

## How to preview a memory before deleting it

To check what a memory contains before you delete it, select the **Preview** control on its
row. The **Memory preview** window opens and shows the stored content. Close the preview
when you finish.

:::note
Previewing helps you confirm that you are deleting the right memories, because you cannot
  reverse a deletion.
:::

## How to select memories to delete

Use the checkboxes in the **Select** column to choose the memories you want to delete.

- To select every memory on the current page, choose **Select page**.
- The **Delete selected** button updates to show how many memories you chose, for example
  **Delete selected (4)**.

## How to delete memories

You can delete your selected memories, or delete all memories at once.

- **Delete selected (n)**: permanently deletes the memories you checked.
- **Delete all (n)**: permanently deletes every memory on the list.

:::warning
Both actions are permanent. You cannot recover deleted memories.
:::

After you start a deletion, the panel shows progress as it works through the memories, for
example `Deleting batch 1...`. When it finishes, you see a confirmation like **Deleted 4
memories**. The deleted memories now show the `deleted` state.

## How to verify the deletion

Check the **Deleted** count in the count line at the top of the panel. It includes the
memories you removed. Each removed memory also shows `deleted` in its **State** column.

## Dashboard address by network

The dashboard address depends on the network:

- **Mainnet:** [memory.walrus.xyz/dashboard](https://memory.walrus.xyz/dashboard)
- **Testnet:** [dev.memwal.ai](https://dev.memwal.ai)

Connect the wallet on the network where you stored the memories.

## What are pre-migration memories?

The Walrus Memory security migration moved the service from its v1 deployment to a new package. Pre-migration memories are memories that Walrus Memory encrypted with Seal under the package that existed before that cutover. The panel keeps reading them through the legacy package so that you can still preview them. The **Delete pre-migration memories** panel shows the date the migration completed, so any memory you stored before that date belongs to the pre-migration set.

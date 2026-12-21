---
title: "Manual Methods"
description: >-
  Lower-level remember_manual, recall_manual, and embed methods for callers that manage
  their own vectors or already have Seal-encrypted payloads in the Python SDK.
keywords:
  - Walrus Memory
  - Walrus Memory
  - Python SDK
  - manual methods
  - embed
  - remember_manual
  - recall_manual
goal:
  description: Call the manual Python SDK methods to register Seal-encrypted bytes with a pre-computed embedding vector, search with a pre-computed vector, and compute embeddings independently from storage.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 200
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - How do I use remember_manual and recall_manual in the Walrus Memory Python SDK?
  - How do I compute an embedding without storing a memory in Walrus Memory?
  - When should I use manual methods vs standard remember/recall in Walrus Memory?
answer: >-
  The Python SDK provides lower-level manual methods on the same Walrus Memory/MemWalSync client:
  `embed` computes a vector without storing anything, `remember_manual` sends
  base64 Seal-encrypted bytes plus a pre-computed vector (the relayer uploads to
  Walrus), and `recall_manual` searches with a pre-computed query vector returning
  raw blob IDs and distances.
---

:::note
Unlike the TypeScript SDK there is **no separate `MemWalManual` class** in Python. The Python SDK is relayer-backed for both the standard `remember` / `recall` flow and the manual methods: `remember_manual` still goes through the relayer, which uploads the ciphertext to Walrus and stores the `{blob_id, vector, owner, namespace}` mapping. The "manual" methods are lower-level entry points on the same `MemWal` / `MemWalSync` client for callers that already have a vector and Seal-encrypted bytes.
:::

Use these when you want to control indexing or do your own vector math. For the standard flow, prefer [`remember` / `recall`](/walrus-memory/python-sdk/usage/memwal).

## `embed`

Compute the embedding vector for text without storing anything. The relayer embeds with `openai/text-embedding-3-small`, so the vector has 1536 dimensions. A vector you pass to `remember_manual` must have the same length.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/memwal-manual.md" target="_blank" className="code-source-link">Source: python-sdk/usage/memwal-manual.md</a>

```python
from memwal import MemWal

memwal = MemWal.create(key="...", account_id="0x...", env="prod")

vec = await memwal.embed("User prefers dark mode.")
print(len(vec.vector))
```

## `remember_manual`

Send base64 Seal-encrypted bytes plus a pre-computed vector. The relayer uploads the ciphertext to Walrus and stores the `{blob_id, vector, owner, namespace}` mapping. The blob is that uploaded ciphertext, and `blob_id` identifies it on Walrus.

This example reuses the `memwal` client and the `vec` result from the [`embed`](#embed) example.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/memwal-manual.md" target="_blank" className="code-source-link">Source: python-sdk/usage/memwal-manual.md</a>

```python
from memwal import RememberManualOptions

result = await memwal.remember_manual(
    RememberManualOptions(
        encrypted_data="<base64-seal-ciphertext>",
        vector=vec.vector,
        namespace="chatbot-prod",   # optional; falls back to client default
    )
)
print(result.id, result.blob_id, result.owner, result.namespace)
```

## `recall_manual`

Search with a pre-computed query vector. Returns raw hits with no decrypted text. You fetch and decrypt the blobs yourself. For the fields in each hit, see [Fields in the recall_manual result](#fields-in-the-recall_manual-result).

This example reuses the `memwal` client from the [`embed`](#embed) example.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/python-sdk/usage/memwal-manual.md" target="_blank" className="code-source-link">Source: python-sdk/usage/memwal-manual.md</a>

```python
from memwal import RecallManualOptions

q = await memwal.embed("What do we know about this user?")
hits = await memwal.recall_manual(
    RecallManualOptions(vector=q.vector, limit=5, namespace="chatbot-prod")
)
for hit in hits.results:
    print(hit.blob_id, hit.distance)
```

## When to use which

| You have… | Use |
| --- | --- |
| Plain text, want it stored | [`remember`](/walrus-memory/python-sdk/usage/memwal) / `remember_and_wait` |
| Plain text, want only the vector | `embed` |
| A vector + Seal-encrypted bytes | `remember_manual` |
| A query vector, want raw hits | `recall_manual` |
| Plain query text, want decrypted matches | [`recall`](/walrus-memory/python-sdk/usage/memwal) |

All four manual entry points exist on both `MemWal` (async) and `MemWalSync` (sync) with identical signatures.

## Fields in the remember_manual result

In the result, `id` is a UUID that the relayer assigns to the stored memory record. `blob_id` is the Walrus blob ID of the uploaded ciphertext, `owner` is the owner address, and `namespace` is the namespace the relayer used.

## Fields in the `recall_manual` result

Each hit in `hits.results` carries these fields. None of them contain decrypted text:

- `blob_id`: The Walrus blob ID of the stored ciphertext. Download and decrypt the blob yourself.
- `distance`: The vector distance between the query and the stored memory.
- `created_at`: The time the relayer stored the memory.
- `importance`: The importance score stored with the memory.

The relayer's `/api/recall/manual` endpoint returns the hits in `results` together with a `total` count.

## Vector validation errors

The relayer checks every vector you supply to `remember_manual` and `recall_manual`. For `remember_manual`, it runs this check before it makes any paid upload to Walrus. The relayer rejects the request with a `BadRequest` error in these cases:

- The vector does not have exactly 1536 dimensions. The error message reads `vector must have exactly 1536 dimensions, got <length>`, where `<length>` is the length you sent.
- A component is not finite (NaN or infinity). The error message names the index of the first such component.

To avoid both errors, pass the vector that `embed` returns.

## Importance scores in recall hits

The `importance` value in a hit is a per-fact bucket score. The extractor emits this score when it writes a memory, and the relayer persists it on `vector_entries.importance`. Each bucket maps to a fixed score:

- `vital`: `0.9`
- `standard`: `0.5`
- `trivial`: `0.2`

The relayer ranker can use importance as a signal alongside semantic similarity and recency. The importance weight defaults to 0, so the score affects ordering only when you set a non-zero importance weight.

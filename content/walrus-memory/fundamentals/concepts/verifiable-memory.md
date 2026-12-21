---
title: Persistent, Verifiable Memory
description: >-
  Why memory stored on Walrus Memory is both durable and verifiable. Covers content-addressed
  blob IDs for integrity, onchain-enforced ownership on Sui, decentralized durability on Walrus,
  and how to inspect each property yourself.
keywords:
  - Walrus Memory
  - Walrus Memory
  - verifiable memory
  - persistent memory
  - content addressing
  - blob ID
  - onchain ownership
  - durability
goal:
  description: Explain what makes a Walrus Memory entry persistent and tamper-evident, identify the onchain and offchain mechanisms that enable verification, and run a spot-check against a real memory entry.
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
  - How is memory verified in Walrus Memory?
  - What makes Walrus Memory memory persistent and tamper-proof?
  - How can I verify that my stored memories have not been altered?
answer: >-
  Walrus Memory provides persistent, verifiable memory through three independent properties:
  content-addressed writes (blob IDs derived from stored bytes prove integrity), onchain-enforced
  ownership (Sui smart contracts control account access independent of the relayer), and
  decentralized durability (encrypted blobs on Walrus survive loss of the relayer database).
---

An AI agent is only as trustworthy as the memory it acts on. If memory can be silently altered, or if the service holding it can rewrite history or lock you out, the agent's decisions cannot be trusted. Walrus Memory gives agents memory that is both **persistent** (it outlives any single process or provider) and **verifiable** (you can confirm the stored data is intact and who controls it).

Verifiability here rests on three independent properties. None of them requires you to trust the relayer.

## How do content-addressed writes prove integrity? {#content-addressed-writes}

Every write to Walrus produces a **blob ID derived from the stored bytes**. The identifier is a function of the content, so the same bytes always produce the same blob ID, and any change to the bytes produces a different one. A blob ID that still resolves is therefore proof that the stored bytes were not altered after the write.

Each memory you store carries its own blob ID. The result of `rememberAndWait` includes a `blob_id`, and every hit returned by `recall` carries the `blob_id` of the memory it matched, so you always have a durable handle to the exact revision that was stored.

:::note
A blob ID addresses the **Seal ciphertext** that Walrus stores, not your plaintext. Seal encrypts your plaintext before Walrus stores it. The blob ID proves the encrypted bytes are intact and unchanged. Confidentiality comes from Seal encryption. Content-addressing provides integrity and immutability on top of it.
:::

Because a new version is a new blob with a new ID, the chain of blob IDs over time is an immutable lineage of revisions. For the versioning pattern built on this property, see [Versioned datasets](/walrus-memory/sdk/versioned-datasets).

## How does Sui enforce memory ownership? {#onchain-enforced-ownership}

Your memory is anchored to a `MemWalAccount` object on Sui. Ownership of that account, and the authorization of the delegate keys that can act on it, are enforced onchain by the smart contract, not by the relayer. A compromised or malicious relayer cannot change who owns an account or forge delegate permissions. It can serve requests, but it cannot rewrite the ownership record.

This is what makes the memory portable and censorship-resistant: control follows the onchain account, so you can move to a different relayer, or self-host one, without losing ownership. If a relayer withholds service or serves a degraded index, that is the recourse: switch relayers and call `restore` for each namespace to re-index your blobs from Walrus. For the full enforcement model, see [Ownership and access](/walrus-memory/fundamentals/concepts/ownership-and-access) and the [data flow and security model](/walrus-memory/fundamentals/architecture/data-flow-security-model).

## How does Walrus keep memory durable? {#decentralized-durability}

The encrypted blobs live on Walrus, which stores data across a decentralized network with no single point of failure. Walrus is the permanent record: the relayer keeps a vector index for fast search, but that index is a cache. If it is lost, `restore` rebuilds it by reading your blobs back from Walrus, decrypting, and re-indexing. The memory survives the loss of the relayer's database because the source of truth is onchain and on Walrus, not in the relayer. For how blobs are written, funded, and read back, see [How storage works](/walrus-memory/fundamentals/architecture/how-storage-works).

## How to verify a memory entry {#verify-it-yourself}

You can check all three properties yourself with a spot-check against a real memory entry. Store a memory with `rememberAndWait`, note the `blob_id` it returns, then work through the three checks below in order: availability, integrity, ownership:

- **Availability:** Call `health()` to confirm the relayer is reachable before you rely on it. This is an unauthenticated liveness check, not a validation of your credentials.
- **Integrity:** Read the `blob_id` off a `recall` result, then resolve it against Walrus by reading the blob back. Possessing the ID is not the proof. The ID is a content-addressed handle to the exact stored ciphertext, so a blob ID that still resolves proves that nobody altered the stored bytes after the write. This is blob-level integrity, and Seal encryption, not content-addressing, protects the plaintext inside.
- **Ownership:** Take your `MemWalAccount` object ID and search for it in a Sui explorer. The account, its owner, and its delegate authorizations are public onchain state that anyone can inspect, independent of the relayer, so confirm that the owner address is yours and that only delegate keys you authorized are listed.

:::note
A dedicated `verify()` helper that reconstructs a memory from its onchain blob object is on the roadmap. Until it ships, verifiability comes from the three properties above: content-addressed blob IDs, onchain-enforced ownership you can inspect on a Sui explorer, and durability backed by Walrus. It is a property of the architecture, not a single SDK call.
:::

## References

- [Versioned datasets](/walrus-memory/sdk/versioned-datasets)
- [Ownership and access](/walrus-memory/fundamentals/concepts/ownership-and-access)
- [Data flow and security model](/walrus-memory/fundamentals/architecture/data-flow-security-model)
- [How storage works](/walrus-memory/fundamentals/architecture/how-storage-works)
- [Agent Storage Loop](/walrus-memory/sdk/agent-storage-loop)

## Fields to check on a `MemWalAccount`

When you open your `MemWalAccount` object on a Sui explorer, for example [Suiscan](https://suiscan.xyz) or [SuiVision](https://suivision.xyz), check these fields:

- `owner`: The Sui wallet address that owns the account. Confirm it matches your wallet address.
- `delegate_keys`: The list of authorized Ed25519 delegate keys, each with a Sui address. Every entry in this list is authorized, so compare each one against the delegate keys you registered.
- `active`: Whether the account is active. A value of `false` means the account is frozen and Seal access is denied.
- `admin_quarantined`: Whether AdminCap containment blocks owner reactivation.
- `created_at`: When the account was created, in epoch milliseconds.

The relayer's public read of an owner's delegate keys lists each onchain key with `public_key` (64 lowercase hex characters, no `0x` prefix), `sui_address`, `label`, and `created_at`. Match these values against the explorer view.

## Look up a blob ID on Walrus Scan

For the integrity check, take the `blob_id` from a `rememberAndWait` or `recall` result and look it up on [Walrus Scan](https://walruscan.com). A blob ID that resolves on Walrus Scan confirms that Walrus stores the encrypted memory blob and that nobody changed it. The check covers the ciphertext only. Seal encryption, not content-addressing, protects the plaintext inside.

## How do you resolve a blob ID?

To run the integrity check, take the `blob_id` from a `rememberAndWait` or `recall` result and look it up on [Walrus Scan](https://walruscan.com). If the blob ID resolves on Walrus Scan, the encrypted memory blob is stored on Walrus and unchanged. This check covers the ciphertext only. Seal encryption protects the plaintext inside it.

## What happens when a memory's storage expires?

A memory persists on Walrus only for the number of epochs you paid for. An epoch is about 2 weeks on Mainnet and about 1 day on Testnet. When the epochs run out, Walrus drops the blob and the memory disappears. Renewal works in two ways:

- **Console uploads:** New assets that you upload through the console renew automatically.
- **Self-managed and agent-owned assets:** The owner of the `Blob` object extends it and pays WAL for more epochs. The blob keeps its blob ID and its place in the relayer's index. Only its expiry epoch moves forward.

Renew before the expiry epoch. Once a blob lapses, you cannot recover its content or renew it. For an extend-before-expiry loop, see [Tracking Agent-Owned Blobs and Storage](/walrus-memory/fundamentals/architecture/tracking-agent-storage).

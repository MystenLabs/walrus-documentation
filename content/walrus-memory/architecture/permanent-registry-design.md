---
title: "Permanent Registry Design"
description: >-
  Design rationale for the permanent append-only AccountRegistry in Walrus Memory,
  explaining why the registry never removes account entries: to prevent Sybil attacks,
  ensure deterministic indexing, and maintain SEAL access integrity.
keywords:
  - Walrus Memory
  - Walrus Memory
  - AccountRegistry
  - permanent registry
  - architecture
  - SEAL
goal:
  description: Explain why the AccountRegistry is append-only, predict what breaks if entries were mutable, and apply this constraint when designing account and key lifecycle flows.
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
  - "Why is the Walrus Memory AccountRegistry permanent and append-only?"
  - "What happens when a Walrus Memory account is deactivated?"
  - "How does the permanent registry prevent Sybil attacks in Walrus Memory?"
answer: >-
  The AccountRegistry is a permanent append-only mapping so that each address can only
  create one MemWalAccount. Walrus Memory treats account deletion as deactivation rather than
  erasure, preventing duplicate Sybil accounts, preserving deterministic indexing for
  offchain systems, and ensuring SEAL encryption identity maps to a single stable
  onchain policy object.
---

## Permanent registry design intent

Walrus Memory keeps the `AccountRegistry` permanent and append-only so that each address can create only one MemWalAccount, indexers can rely on a stable mapping, and the Seal encryption identity maps to a single onchain policy object.

The `AccountRegistry` shared object in Walrus Memory is a permanent append-only mapping of `owner_address -> account_id`. Even if you deactivate or delete your account, your address remains in the registry, because deletion is treated as deactivation (freezing) rather than true erasure.

**Design rule:** The contract never removes or replaces an `AccountRegistry` entry. When you design account and key lifecycle flows, deactivate an account instead of deleting it, and expect the address to keep its original account ID.

## Security and architecture rationale
1. **Preventing duplicate Sybil accounts:**
   By maintaining a permanent record, the registry ensures that an address can only ever create exactly one MemWalAccount. This simplifies offchain indexing and prevents abuses related to account recreation.
   
2. **Deterministic indexing:**
   Indexers rely on a strict 1:1 mapping between your wallet address and your Walrus Memory storage container. If you could delete an account and recreate it with a different ID, offchain historical data queries and relational integrity would break.

3. **Data immutability context:**
   In Web3, identity is persistent. Walrus Memory treats the deletion of an account as a deactivation (freezing) rather than true erasure, which aligns with blockchain state patterns. The account remains frozen, preserving the historical linkage.

4. **Seal access integrity:**
   If an address could recreate its account, old data encrypted under a Seal identity that ends in `bcs(owner)` followed by `bcs(access_counter_version)` could become unpredictably accessible or orphaned depending on the new configuration. A permanent registry guarantees that the encryption identity mathematically maps to a single, stable onchain policy object forever.

## How account deactivation works

Deactivation does not freeze the `MemWalAccount` object at the Sui protocol level. The account is a shared object with an `active` boolean field, and `deactivate_account` sets that field to false. While the account is inactive, it denies Seal access and new delegate keys, but the owner can still remove delegate keys. Deactivating the account also increments `access_counter_version`, so memories written later use a new Seal identity.

Reactivation depends on how the account became inactive:

- **Owner deactivation:** `deactivate_account` sets `active` to false. The owner can call `reactivate_account` to make the account active again.
- **Admin quarantine:** An AdminCap holder calls `admin_deactivate_account`, which sets `active` to false and increments `access_counter_version`. The owner cannot call `reactivate_account` while the account is quarantined. After the AdminCap holder calls `admin_clear_quarantine`, the owner can reactivate the account with `reactivate_account`.

In every case, the registry entry for the address stays in place.

## Seal key ID construction

The Seal key ID must end with `BCS(owner_address) ‖ BCS(access_counter_version)`. That tail is the owner's 32 bytes followed by the account's 8-byte little-endian rotation counter. Any bytes can precede the tail. The SDK puts a namespace there, so its full layout is `id = hex(utf8(namespace)) || hex(ownerAddress[2:]) || hex(u64le(counter))`. The Seal SDK adds the package ID prefix automatically.

`seal_approve` applies the tail check to owners and delegates alike, and it rejects any counter above the account's current one. Read the counter fresh from chain immediately before you encrypt. If you encrypt under a stale counter, a delegate you just removed can still decrypt the data.

## Delegate keys after deactivation and reactivation

Delegate keys stay registered while the account is frozen, and the owner can still remove compromised keys. Because deactivation increments the counter, no key holder can obtain a Seal key for the new counter until the owner reactivates the account. This protects memories written during the freeze. Reactivation does not increment the counter again: every key that is still a delegate is authorized for the current counter. To cut off a delegate permanently, remove its key, which also increments the counter.

Rotation is forward-only. Memories written under an older counter stay readable with the older key by any delegate authorized at that time, including a delegate you have since removed: removing a key increments the counter but does not take back an older Seal key the delegate already fetched, so it can still decrypt data encrypted under that older counter. To retract that access, re-encrypt those memories.

## Encode the owner address in the Seal key ID

The owner segment of the Seal key ID is the hex encoding of the owner's 32 raw address bytes, with no `0x` prefix. On the Move side, `seal_approve` compares the same 32 bytes in raw form.

Normalize the address to its full 32-byte form before you strip `0x`. A short-form address such as `0x1` hex-decodes to fewer than 32 bytes. The onchain suffix check then fails, and the ciphertext becomes permanently undecryptable even though encryption reports success.

The server's `buildSealEncryptId` helper normalizes the owner, strips the prefix, and appends the counter:

```ts
export function buildSealEncryptId(owner: string, counter: bigint): string {
  const ownerHex = normalizeSuiAddress(owner).slice(2);
  return `${ownerHex}${toHex(bcs.u64().serialize(counter).toBytes())}`;
}
```

## Namespace prefix in the Seal key ID

The namespace prefix in the SDK key ID is the memory namespace. In `MemWalManual`, the optional `namespace` config field sets it, and it defaults to `default`. Each namespace produces a distinct Seal key. The namespace is an organization boundary, not an authorization boundary: every delegate on the account can request the key for every namespace.

## Re-encrypted memories and blob IDs

Walrus never overwrites a blob in place. The blob ID derives from the stored ciphertext, so storing a re-encrypted memory creates a new blob with a new blob ID. The previous blob keeps its own ID and its original bytes, so record the new blob ID after you re-encrypt.

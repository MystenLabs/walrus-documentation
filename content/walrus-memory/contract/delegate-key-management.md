---
title: "Delegate Key Management"
description: >-
  Guide to the delegate key lifecycle in Walrus Memory, covering key generation, onchain registration, SDK usage, revocation, limits, and account deactivation as an emergency kill switch.
keywords:
  - Walrus Memory
  - Walrus Memory
  - delegate key
  - Ed25519
  - key management
  - authentication
goal:
  description: Generate a delegate key pair, register it onchain to a MemWalAccount, authenticate SDK requests with it, and revoke it when access should end.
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
  - "How do I create and register a delegate key for Walrus Memory?"
  - "How do I revoke a Walrus Memory delegate key?"
  - "What is the delegate key limit per Walrus Memory account?"
answer: >-
  Delegate keys are lightweight Ed25519 keypairs used for Walrus Memory SDK authentication. They are generated client-side, registered onchain in a MemWalAccount by the owner, and verified by the relayer on every request. Each account supports up to 20 delegate keys, and the owner can revoke any key or deactivate the entire account as an emergency kill switch.
---

Delegate keys are lightweight Ed25519 keys used for SDK authentication. They are registered onchain in a `MemWalAccount` and verified by the relayer on every request.

## Why use delegate keys?

- Apps need a usable key for API calls without exposing the owner wallet
- Users should not hand over the owner wallet for day-to-day memory access
- Different apps or devices can each have their own delegate key with a descriptive label

## How to manage a delegate key

Follow these steps to generate, register, use, and revoke a delegate key:

### 1. Generate a delegate keypair

Use the SDK's `generateDelegateKey()` helper to create a new Ed25519 keypair:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/contract/delegate-key-management.md" target="_blank" className="code-source-link">Source: contract/delegate-key-management.md</a>

```ts
import { generateDelegateKey } from "@mysten-incubation/memwal/account";

const delegate = await generateDelegateKey();
// delegate.privateKey — hex string, store securely
// delegate.publicKey — 32-byte Uint8Array
// delegate.suiAddress — derived Sui address (0x...)
```

### 2. Register the public key onchain

Only the account owner can add delegate keys:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/contract/delegate-key-management.md" target="_blank" className="code-source-link">Source: contract/delegate-key-management.md</a>

```ts
import { addDelegateKey } from "@mysten-incubation/memwal/account";

await addDelegateKey({
  packageId: "0x...",
  registryId: "0x...",
  accountId: "0x...",
  publicKey: delegate.publicKey,
  label: "MacBook Pro",
  suiPrivateKey: "suiprivkey1...", // or walletSigner
});
```

### 3. Use the private key in the SDK

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/contract/delegate-key-management.md" target="_blank" className="code-source-link">Source: contract/delegate-key-management.md</a>

```ts
import { MemWal } from "@mysten-incubation/memwal";

const memwal = MemWal.create({
  key: delegate.privateKey,
  accountId: "0x...",
});
```

### 4. Revoke the delegate key

Removing a delegate key prevents future relayer access from that key:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/contract/delegate-key-management.md" target="_blank" className="code-source-link">Source: contract/delegate-key-management.md</a>

```ts
import { removeDelegateKey } from "@mysten-incubation/memwal/account";

await removeDelegateKey({
  packageId: "0x...",
  registryId: "0x...",
  accountId: "0x...",
  publicKey: delegate.publicKey,
  suiPrivateKey: "suiprivkey1...", // or walletSigner
});
```

Removal does not take effect immediately. The relayer can keep accepting the removed key for up to 30 seconds, until its cached verification expires, and for up to about 10.5 minutes in total while the relayer cannot read the chain. For details, see [how quickly delegate key removal takes effect](#how-quickly-does-delegate-key-removal-take-effect).

## What are the delegate key limits?

- Each account supports up to **20 delegate keys**
- Each delegate key must be a valid 32-byte Ed25519 public key
- Duplicate keys are rejected (error code 0)
- Only the account owner can add or remove delegate keys

## What happens when you deactivate an account?

An account owner can deactivate (freeze) their account. When deactivated:

- Seal decryption access is denied for all keys (owner and delegates)
- New delegate keys cannot be added; the owner might still remove compromised keys
- The owner can reactivate the account unless an AdminCap quarantine is active

This is useful as an emergency kill switch if a key is compromised.

## How quickly does delegate key removal take effect?

The relayer caches each successful delegate key verification for up to 30 seconds, keyed by account and public key. After you remove a key onchain, that key can keep authenticating at the relayer for at most 30 seconds, until its cached verification expires. While the relayer cannot read the chain, it keeps serving a cached verification for up to 10 minutes past that window, so a removed key can authenticate for up to about 10.5 minutes during an outage. Removal also does not take back plaintext the delegate already read or decryption keys it already obtained.

## How Seal controls decryption access

[Seal](/walrus-memory/fundamentals/architecture/data-flow-security-model) controls who can decrypt memories. The contract's `seal_approve` function is the Seal policy. It releases decryption keys only when the caller meets both of these conditions:

- The caller is the account owner, or the caller's Sui address is in the account's `delegate_keys` list.
- The account is active. If you deactivate the account, the policy denies all Seal access.

Delegate authorization is account-wide. A namespace changes the Seal identity, but it does not stop another delegate on the same account from requesting that key.

## Where do you get the registry ID?

The `registryId` parameter is the object ID of the shared onchain `AccountRegistry` for your Walrus Memory deployment. Like `packageId`, its value depends on the network you target. For the network-specific values, see [Network IDs](/walrus-memory/contract/overview#network-ids).

Browser apps usually read the registry ID from a build-time public variable instead of hard-coding it:

- `VITE_MEMWAL_REGISTRY_ID`: Onchain registry object ID for a Vite app build
- `NEXT_PUBLIC_MEMWAL_REGISTRY_ID`: Onchain registry object ID for a Next.js app build

The registry ID is a public value, so it is safe to expose in a browser build. Do not reuse the relayer's server variable `MEMWAL_REGISTRY_ID` for this purpose.

## Relayer grace period during chain outages

The relayer constant `DELEGATE_VERIFY_STALE_GRACE` sets the outage window to `from_secs(600)`, which is 10 minutes. The relayer uses this grace period only while it cannot read the chain at all. Whenever the chain answers, revocation latency stays at the 30-second cache window.

## List the delegate keys on an account

The SDK account entry point does not export a function that lists delegate keys. To enumerate the keys on a `MemWalAccount`, use the read functions in the `account` Move module:

- `delegate_count`: Returns the number of delegate keys.
- `delegate_key_at`: Returns the public key at an index.
- `delegate_address_at`: Returns the derived Sui address at an index.
- `delegate_label_at`: Returns the label at an index.

The relayer API also offers a public, unauthenticated read of an owner's delegate keys. It returns each key's `public_key`, `sui_address`, `label`, and `created_at`, and never returns a private key.

## Recover the public key from a stored private key

You do not need to store the public key separately. Pass the stored hex private key to the SDK utility `delegateKeyToPublicKey` and await the result to get the public key bytes. If you already have a `MemWal` client for the key, `memwal.getPublicKeyHex()` returns the same public key as a hex string.

---
title: "Ownership and Delegates"
description: >-
  Programmable permissions and explicit ownership in Walrus Memory. Covers how owners control
  their memory through cryptographic keys, how delegates are granted access for agents and
  services, and how access control is enforced onchain by Sui smart contracts.
keywords:
  - Walrus Memory
  - ownership
  - delegates
  - access control
  - permissions
  - Sui smart contract
  - delegate key
  - MemWalAccount
  - encryption
  - relayer
goal:
  description: Distinguish account ownership from delegate access, determine the right key type for each use case, and apply the access model to restrict or share memory across agents and apps.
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
  - How does ownership work in Walrus Memory?
  - What are delegates in Walrus Memory and how do they get access?
  - How is access control enforced in Walrus Memory?
answer: >-
  Memory belongs to the owner recorded in a MemWalAccount. The SDK's accountId selects that
  account, while key authenticates an authorized delegate; passing a delegate key does not
  change ownership. Delegates access memory across all namespaces in the account. The relayer
  verifies account authorization, and the Seal contract policy controls decryption-key access.
---

Walrus Memory puts you in full control of your memory. Programmable permissions and explicit ownership define how memory is shared, accessed, and updated, with delegate access for agents and workflows.

## Ownership

Memory content is stored on Walrus under the owner address recorded in a `MemWalAccount`. The account registry permits one account per owner address. The SDK's `accountId` is the account object ID, not the wallet address.

For the relayer-backed client, `key` is a registered delegate private key used to authenticate requests. Its derived wallet address identifies the delegate, not the account owner. The relayer resolves the owner from the selected account.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/fundamentals/concepts/ownership-and-access.md" target="_blank" className="code-source-link">Source: fundamentals/concepts/ownership-and-access.md</a>

```ts
const memwal = MemWal.create({
  key: process.env.MEMWAL_PRIVATE_KEY!, // delegate private key
  accountId: process.env.MEMWAL_ACCOUNT_ID!, // MemWalAccount object ID
  serverUrl: process.env.MEMWAL_SERVER_URL,
  namespace: "personal",
});
```

In a [multi-tenant server app](/walrus-memory/sdk/cookbook-multi-tenant), the operator owns the account and the memories stored through it. An end user signs in with a wallet to prove identity to that application. Signing in does not create an account for the user or give the user ownership of those memories.

Ownership is separate from payment; see [Managed relayer costs](/walrus-memory/relayer/public-relayer#storage-costs).

## Delegates

A delegate is a keypair registered on the account by its owner. The delegate signs requests, and its authority comes from that registration. The owner can add and remove delegates without giving them the owner wallet key.

This enables 2 use cases:

- **Agent access:** give each agent a separate key so you can label and revoke it individually.
- **Service access:** authorize a backend to read and write memory under the owner's account without handing over account-management credentials.

:::warning
Delegate keys are not scoped to a namespace or a read-only subset of memory. An authorized delegate can access memories across every namespace in the account. Namespaces organize data and scope queries; a multi-tenant application must authenticate users and choose the allowed namespace on its server.
:::

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/fundamentals/concepts/ownership-and-access.md" target="_blank" className="code-source-link">Source: fundamentals/concepts/ownership-and-access.md</a>

```mermaid
flowchart TD
    Owner[Owner Wallet]
    D1[Delegate A<br/>AI agent]
    D2[Delegate B<br/>Backend service]
    Memory[Owner's memories<br/>All account namespaces]

    Owner -->|grants and revokes access| D1
    Owner -->|grants and revokes access| D2
    D1 -->|reads/writes| Memory
    D2 -->|reads/writes| Memory
```

## Access control enforcement

Account authorization and application-user authorization operate at different levels:

- The owner's wallet address controls the account and delegate registrations onchain.
- The relayer verifies that the signing delegate is authorized for the selected account before serving memory requests.
- The [Seal](/walrus-memory/fundamentals/architecture/data-flow-security-model) contract policy checks the owner or registered delegate before releasing decryption keys.
- An application using one account for many users enforces each user's namespace access in its own server. The account contract does not distinguish those application users.

Removing a delegate increments the account's rotation counter, which produces a new encryption identity used by writes after the removal; it does not re-encrypt existing memories. It does not take back plaintext the delegate already read, or decryption keys it already obtained. Keep the owner key secure so you can manage and replace delegate keys. See [Delegate key management](/walrus-memory/contract/delegate-key-management) for revocation steps.

## What happens to encryption when you remove a delegate?

The encryption identity is the [Seal](/walrus-memory/fundamentals/architecture/data-flow-security-model) key ID. Every key ID ends with `BCS(owner_address) ‖ BCS(access_counter_version)`. In this notation, each `BCS(...)` term is the value serialized with Binary Canonical Serialization (BCS), and `‖` joins the 2 serialized byte sequences end to end. `access_counter_version` is a rotation counter on the `MemWalAccount`. Removing a delegate or freezing the account increments the counter. The new counter produces a different identity, and therefore a different key that the removed delegate cannot fetch. Writes after the removal use the new identity. Encrypt under a counter that you read fresh from chain, and never under a cached value. `seal_approve` rejects any counter above the account's current one, so an authorized delegate cannot pre-fetch keys for future identities.

Rotation is forward-only. Memories written under an older counter stay readable with the older key. To retract them, you must re-encrypt them.

## Register and remove delegates

Create the account and a delegate key on the [Walrus Memory dashboard](https://memory.walrus.xyz). To register a delegate programmatically, the owner calls `addDelegateKey` with the delegate public key. To remove a delegate, use the dashboard or call `removeDelegateKey` from `@mysten-incubation/memwal/account` with the **owner** credentials. Keep the owner key offline, not on your application server.

The relayer rejects a delegate key that exists locally but is not registered on the selected account, or that is registered on a different account or network. For the full lifecycle, see [Delegate key management](/walrus-memory/contract/delegate-key-management).

## How is the one-account-per-address limit enforced?

The `memwal::account` smart contract enforces the one-account limit onchain through the `AccountRegistry`, not through the relayer or SDK. `create_account(registry, clock)` creates one `MemWalAccount` per address. To check whether an address already has an account before you create one, call `has_account(registry, addr)`.

## Delegate public key format

Pass the delegate public key to `addDelegateKey` and `removeDelegateKey` as a raw Ed25519 public key, either as a 32-byte `Uint8Array` or as a hex string. The SDK converts a hex string to bytes and throws `Invalid Ed25519 public key length` if the key is not 32 bytes. `generateDelegateKey()` returns `publicKey` as a `Uint8Array`, so you can pass it directly. In hex form, the key is 64 characters without a `0x` prefix. This is the same value that the dashboard shows as the Agent ID and that `memwal.getPublicKeyHex()` returns. The contract derives the delegate's Sui address from this public key onchain.

## Restrict namespaces in a multi-tenant server

Choose the namespace on the server for each request. Verify the user's wallet signature server-side, then derive the namespace from the verified address. Never take the namespace or raw address from an unauthenticated request body. If a client can send its own namespace, any user can read another user's bucket. The [multi-tenant cookbook](/walrus-memory/sdk/cookbook-multi-tenant) derives a deterministic namespace from the address:

```ts
// lib/memory/namespace.ts
export function userNamespace(walletAddress: string): string {
  return `myapp-${walletAddress.toLowerCase()}`;
}
```

Namespaces match exactly, with no prefix or hierarchy, so lowercase the address. Otherwise `0xAB…` and `0xab…` become different buckets. Prefix the namespace with your app name so multiple apps can share one account without colliding. Keep the namespace stable. A timestamp or session ID in the namespace loses the user's history on the next request.

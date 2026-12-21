---
title: "Smart Contract Overview"
description: >-
  Overview of the Walrus Memory smart contract (memwal::account) deployed on Sui, covering the onchain account model, key objects (AccountRegistry, MemWalAccount, DelegateKey), entry and view functions, events, and error codes.
keywords:
  - Walrus Memory
  - Walrus Memory
  - smart contract
  - Move module
  - Sui
  - onchain account
goal:
  description: Map the MemWalAccount object model, identify the key onchain functions for creating and managing accounts, and explain how identity and access are enforced at the contract layer.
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
  - "What does the Walrus Memory smart contract manage?"
  - "What are the key objects in the Walrus Memory onchain account model?"
  - "What entry functions does the Walrus Memory Move module expose?"
answer: >-
  The Walrus Memory smart contract (memwal::account) is a Move module on Sui that manages onchain identity, delegate key authorization, SEAL access control, and account lifecycle (activation and deactivation). Key objects include AccountRegistry (prevents duplicate accounts), MemWalAccount (stores owner, delegate keys, and active status), and DelegateKey (Ed25519 public key with label and derived Sui address).
---

The smart contract (`memwal::account`) defines the onchain account model for Walrus Memory. It is a Move module deployed on Sui.

## Network IDs

These are the onchain IDs for the current public Walrus Memory deployments:

### Staging (Testnet)

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/contract/overview.md" target="_blank" className="code-source-link">Source: contract/overview.md</a>

```env
SUI_NETWORK=testnet
MEMWAL_PACKAGE_ID=0x0a625e2db2af6f591a4c80a3d8551ddf11656089cc3a20c5e9e7f8fb75b9265c
MEMWAL_REGISTRY_ID=0x736aef9906798fca4460490ccdf8e8502ef170122dc26ecae32111b78c6b42dd
```

### Production (Mainnet)

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/contract/overview.md" target="_blank" className="code-source-link">Source: contract/overview.md</a>

```env
SUI_NETWORK=mainnet
MEMWAL_PACKAGE_ID=0xe7c16fbea0560e7057e2bf7422feaa4fb313749fc69c9e9092fac7a33b81d7f5
MEMWAL_REGISTRY_ID=0x8bf82c9e09e36b8d1c38298f68b7cb68e7b8762887e7592add9986d5e9cf199f
```

For relayer setup and environment variable usage, see [Self-Hosting](/walrus-memory/relayer/self-hosting) and [Environment Variables](/walrus-memory/reference/environment-variables).

## What does the contract manage?

- **Ownership:** Who owns a Walrus Memory account
- **Delegate keys:** Which Ed25519 keys are authorized to act through the relayer
- **Seal access control:** Who can decrypt encrypted memories through `seal_approve`, which approves only the account owner or the holder of an authorized delegate key and denies any other caller with `ENoAccess` (error code 100)
- **Account lifecycle:** Activation and deactivation (freeze and unfreeze)

The contract does not store memory content. It only manages identity, permissions, and access control.

## What types make up the account model?

The account model uses the `AccountRegistry` and `MemWalAccount` objects and the `DelegateKey` struct.

### `AccountRegistry`

A shared object created at module publish time. It tracks all MemWalAccount objects and prevents duplicate account creation (one account per Sui address).

### `MemWalAccount`

A shared object representing a single user's account. It stores:

| Field               | Type                  | Description                                            |
| ------------------- | --------------------- | ------------------------------------------------------ |
| `owner`             | `address`             | The Sui wallet address that owns this account          |
| `delegate_keys`     | `vector<DelegateKey>` | List of authorized Ed25519 delegate keys               |
| `created_at`        | `u64`                 | Account creation timestamp (epoch ms)                  |
| `active`            | `bool`                | Whether the account is active (false = frozen)         |
| `admin_quarantined` | `bool`                | Whether an AdminCap holder quarantined the account with `admin_deactivate_account`, which blocks owner reactivation |

### `DelegateKey`

A struct stored inside `MemWalAccount.delegate_keys`:

| Field         | Type         | Description                                 |
| ------------- | ------------ | ------------------------------------------- |
| `public_key`  | `vector<u8>` | Ed25519 public key (32 bytes)               |
| `sui_address` | `address`    | Sui address derived from this Ed25519 key   |
| `label`       | `String`     | Human-readable label (for example, MacBook Pro) |
| `created_at`  | `u64`        | Key addition timestamp (epoch ms)           |

## Limits

- **Maximum delegate keys per account:** 20

## Error codes

| Code | Name                            | Description                                               |
| ---- | ------------------------------- | --------------------------------------------------------- |
| 0    | `EDelegateKeyAlreadyExists`     | Key already registered in this account                    |
| 1    | `EDelegateKeyNotFound`          | Key not found when trying to remove                       |
| 2    | `ETooManyDelegateKeys`          | Account has reached the 20-key limit                      |
| 3    | `EAccountAlreadyExists`         | Address already has an account                            |
| 4    | `ENotOwner`                     | Caller is not the account owner                           |
| 5    | `EInvalidPublicKeyLength`       | Public key is not exactly 32 bytes                        |
| 6    | `EAccountDeactivated`           | Account is frozen, operation denied                      |
| 7    | `EWrongVersion`                 | Registry behavior version does not match this package     |
| 12   | `EMigrationFinalized`           | The one-way migration latch is already closed             |
| 13   | `ENotLegacyImported`            | Import-only operation targeted a native account           |
| 14   | `EInvalidMigrationProof`        | Account or delegate is absent from the pinned manifest    |
| 15   | `EAllowlistRootAlreadyPinned`   | A root must be corrected with `repin_allowlist_root`      |
| 16   | `EAllowlistRootMismatch`        | MigrationCap root differs from the pinned root            |
| 17   | `EAllowlistRootNotPinned`       | Migration cannot begin or finalize before root pinning    |
| 18   | `EMigrationInProgress`          | Owner mutation is blocked until migration finalizes       |
| 19   | retired                         | Previously blocked delegate hydration after quarantine    |
| 20   | `EAccountQuarantined`           | Admin quarantine blocks owner reactivation                |
| 21   | `EMigrationImportCountMismatch` | Imported totals differ from the pinned manifest totals    |
| 22   | `EInvalidCompletionEvidence`    | Finalization digest or evidence lifetime is invalid       |
| 23   | `ECompletionEvidenceExpired`    | Completion evidence expired before execution              |
| 24   | `EAllowlistRepinAfterImport`    | Root and counts cannot change after any import            |
| 100  | `ENoAccess`                     | Seal access denied, caller is neither owner nor delegate |

## Which entry functions does the contract expose?

| Function                                                         | Description                                                                                              |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `create_account(registry, clock)`                                | Create a new MemWalAccount (one per address); `clock` records the account creation timestamp             |
| `add_delegate_key(account, registry, public_key, label, clock)`  | Add a delegate key; the contract derives its Sui address from the public key and uses `clock` to record the key addition timestamp (owner only) |
| `remove_delegate_key(account, registry, public_key)`             | Remove a delegate key (owner only)                                                                       |
| `deactivate_account(account, registry)`                          | Freeze the account, Seal access and new delegate keys denied; removals remain available (owner only)    |
| `reactivate_account(account, registry)`                          | Unfreeze the account unless Admin quarantine is active (owner only)                                      |
| `admin_deactivate_account(admin, account)`                       | Quarantine and freeze a compromised account (AdminCap only)                                              |
| `admin_clear_quarantine(admin, registry, account)`               | Release quarantine through the current registry version without reactivating the account (AdminCap only) |
| `pin_allowlist_root(admin, registry, root, accounts, delegates)` | One-time commitment to the reviewed migration manifest and exact import totals                           |
| `mint_migration_cap(admin, registry, root)`                      | Create proof-bound import authority for a migration worker                                               |
| `legacy_import_account(cap, registry, ...)`                      | Import one manifest-proven V1 account without an owner signature                                         |
| `legacy_import_delegate_key(cap, registry, account, ...)`        | Hydrate one manifest-proven V1 delegate; duplicate imports are no-ops                                    |
| `finalize_migration(admin, registry, clock, digest, expiry)`     | Permanently close imports after exact totals and fresh completion evidence                               |
| `seal_approve(id, registry, account)`                            | Seal policy, authorizes the account owner or a delegate key holder to decrypt, denied while the account is frozen |

## View functions

| Function                             | Description                                      |
| ------------------------------------ | ------------------------------------------------ |
| `is_delegate(account, public_key)`   | Check if a public key is an authorized delegate  |
| `is_delegate_address(account, addr)` | Check if a Sui address is an authorized delegate |
| `owner(account)`                     | Get the owner address                            |
| `delegate_count(account)`            | Get the number of delegate keys                  |
| `has_account(registry, addr)`        | Check if an address already has an account       |
| `is_active(account)`                 | Check if the account is active                   |
| `is_admin_quarantined(account)`      | Check whether Admin containment is active        |

## Events

| Event                      | Emitted when                                            |
| -------------------------- | ------------------------------------------------------- |
| `AccountCreated`           | A new account is created                                |
| `DelegateKeyAdded`         | A delegate key is added to an account                   |
| `DelegateKeyRemoved`       | A delegate key is removed from an account               |
| `AccountDeactivated`       | An account is frozen                                    |
| `AccountReactivated`       | A frozen account is unfrozen                            |
| `AccountQuarantined`       | Admin containment is applied                            |
| `AccountQuarantineCleared` | Admin containment is released; the account stays frozen |

## V1 account migration

The migration imports existing V1 accounts and their delegate keys into the current package, so migrated users do not need to onboard again. Operators run it in this order:

1. An `AdminCap` holder calls `pin_allowlist_root` once with the 32-byte Blake2b root of the reviewed manifest and the exact import totals.
2. The `AdminCap` holder calls `mint_migration_cap` with the pinned root and hands the `MigrationCap` to a migration worker.
3. The worker calls `legacy_import_account` and `legacy_import_delegate_key`, then burns its `MigrationCap`.
4. The `AdminCap` holder calls `finalize_migration`, which closes imports and makes any surviving `MigrationCap` inert.

Until finalization, `create_account`, `add_delegate_key`, `remove_delegate_key`, `deactivate_account`, and `reactivate_account` abort with `EMigrationInProgress`.

## Frozen account behavior

For what a frozen account denies and allows, see [Which entry functions does the contract expose?](#which-entry-functions-does-the-contract-expose). A second `deactivate_account` call on a frozen account aborts with `EAccountDeactivated`, so the owner cannot trigger a duplicate `AccountDeactivated` event.

## Retire a `MigrationCap`

When a migration worker finishes its imports, burn its `MigrationCap` by passing the cap by value to `burn_migration_cap`. After you call `finalize_migration`, any surviving cap becomes inert. The `AdminCap` has no burn path, so keep it under secure governance for future upgrades.

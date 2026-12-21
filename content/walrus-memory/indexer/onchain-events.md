---
title: "Onchain Events"
description: >-
  The Sui events emitted by the Walrus Memory smart contract and how the indexer
  uses them to update local backend state, including current coverage details.
keywords:
  - Walrus Memory
  - onchain events
  - Sui events
  - indexer
  - smart contract
  - AccountCreated
  - DelegateKeyAdded
  - DelegateKeyRemoved
  - AccountDeactivated
  - AccountReactivated
  - AccountQuarantined
goal:
  description: List the onchain events emitted by the Walrus Memory contract, identify which ones the indexer currently processes, and understand the gap for events not yet covered.
  requires:
    - has_frontmatter:
        - title
        - description
        - keywords
      label: Has required frontmatter fields
    - min_words: 100
      label: Needs more content depth
    - has_questions: true
      label: Needs questions for AI search visibility
    - has_answer: true
      label: Needs answer summary for AI citation
questions:
  - "What onchain events does the Walrus Memory contract emit?"
  - "Which Sui events does the Walrus Memory indexer listen to?"
  - "What fields are included in the AccountCreated event?"
answer: >-
  The Walrus Memory contract emits AccountCreated, DelegateKeyAdded, DelegateKeyRemoved,
  AccountDeactivated, and AccountReactivated events. The indexer currently targets the
  AccountCreated event flow as its primary sync path; delegate key and activation events
  may be indexed in future iterations.
---

The indexer listens to Sui events emitted by the Walrus Memory contract and uses them to update local backend state.

## Events

The Walrus Memory contract emits the following events:

| Event | Emitted when | Fields |
|-------|-------------|--------|
| `AccountCreated` | A new account is created | `account_id`, `owner` |
| `DelegateKeyAdded` | A delegate key is added | `account_id`, `public_key`, `sui_address`, `label` |
| `DelegateKeyRemoved` | A delegate key is removed | `account_id`, `public_key` |
| `AccountDeactivated` | An account's `active` flag changes to false (owner `deactivate_account`, or `admin_deactivate_account` only if the account was still active; see [Account freeze and quarantine states](#account-freeze-and-quarantine-states)) | `account_id`, `owner` |
| `AccountReactivated` | A frozen account is unfrozen | `account_id`, `owner` |
| `AccountQuarantined` | Admin containment is applied | `account_id`, `owner` |
| `AccountQuarantineCleared` | Admin containment is released | `account_id`, `owner` |

## Current coverage

The indexer currently targets the `AccountCreated` event flow as its primary sync path. Delegate key events and account activation events are part of the broader design and might be indexed in future iterations.

## Account freeze and quarantine states

Owner deactivation and admin quarantine use separate flags on the account. The `active` flag records whether the account is frozen. The `admin_quarantined` flag records admin containment, which only an AdminCap holder can apply or clear. While the account is quarantined, the owner cannot reactivate it. `AccountDeactivated` reports that the `active` flag changed to false. The following 2 calls emit it:

- The owner calls `deactivate_account`. The call aborts if the account is already deactivated.
- An AdminCap holder calls `admin_deactivate_account`. If the account is not already quarantined, this sets the `admin_quarantined` flag and emits `AccountQuarantined`, and also emits `AccountDeactivated` if the account was still active. A repeat call on a quarantined account returns without emitting events.

While quarantine is active, the owner cannot reactivate the account. `admin_clear_quarantine` releases quarantine without reactivating the account. The account stays frozen until the owner calls `reactivate_account`.

## How the indexer uses `AccountCreated`

The indexer runs on the Sui checkpoint-ingestion framework. It reads checkpoints from a remote checkpoint store and picks out `AccountCreated` events from the Walrus Memory package. For each event, it inserts an `account_id → owner` mapping into the `accounts` table. The relayer uses this same PostgreSQL database, so it can resolve accounts quickly. The framework records the indexer's checkpoint watermark, which lets it resume after restarts.

## Repeat admin deactivation calls

The early return in `admin_deactivate_account` checks only the `admin_quarantined` flag. When an account is already quarantined, the call emits neither `AccountQuarantined` nor `AccountDeactivated`, whatever the value of the `active` flag. It also does not rotate the access counter again.

## What is the access counter?

The access counter (`access_counter_version`) is the account's SEAL identity counter. Every SEAL key ID ends with the counter, so rotating it retires every key already handed out from decrypting ciphertext written at later counters. Withdrawing access, such as removing a delegate or freezing the account, rotates the counter. Ciphertext written under an older counter stays readable with the older key.

`admin_deactivate_account` rotates the counter even when the account is already inactive. A key issued before quarantine therefore cannot decrypt ciphertext written at the new counter after quarantine clears. The early return on an already quarantined account skips this rotation, so incident-response retries do not bump the counter once per call.

## Event field types

Every account event (`AccountCreated`, `AccountDeactivated`, `AccountReactivated`, `AccountQuarantined`, and `AccountQuarantineCleared`) has `account_id: ID` and `owner: address`. The delegate key events use the following Move types:

```move
    public struct DelegateKeyAdded has copy, drop {
        account_id: ID,
        public_key: vector<u8>,
        sui_address: address,
        label: String,
    }

    public struct DelegateKeyRemoved has copy, drop {
        account_id: ID,
        public_key: vector<u8>,
        sui_address: address,
    }
```

`public_key` holds the raw Ed25519 public key bytes, which must be exactly 32 bytes. `label` is a plain `String`, not an optional value. `DelegateKeyRemoved` also carries `sui_address`.

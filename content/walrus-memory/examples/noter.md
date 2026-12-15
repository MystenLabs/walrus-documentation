---
title: Noter Example
description: A note-taking app that turns note content into structured, searchable memories with the analyze operation and zkLogin sign-in.
keywords:
- noter
- example app
- analyze
- fact extraction
- zkLogin
- notes
- Next.js
- per-request client
- Redis
- Enoki
- tRPC
- delegate key
---

The noter example (`apps/noter`) is a note-taking app with zkLogin sign-in, so users authenticate with OAuth instead of managing a wallet. It shows the note-to-memory pattern: free-form writing becomes structured facts that recall can find later.

## How it uses Walrus memory

Noter creates a Walrus Memory client for each request and uses `analyze` to turn note content into discrete facts, which the relayer stores as separate memories, and returns the text of each extracted fact:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/apps/noter/package/feature/note/lib/pdw-client.ts" target="_blank" className="code-source-link">Source: apps/noter/package/feature/note/lib/pdw-client.ts</a>

```ts
export async function extractMemories(
  _userId: string,
  text: string,
  key?: string | null,
  accountId?: string | null,
): Promise<string[]> {
  try {
    const memwal = getMemWalClient(key, accountId);
    const result = await memwal.analyze(text);
    return (result.facts ?? []).map((f) => f.text);
  } catch (error) {
    console.error("[extractMemories] Error:", error);
    return [];
  }
}
```

Because `analyze` stores each extracted fact as its own memory, later recall returns the specific fact that matches a query instead of a whole note. The user configures the delegate key and account at runtime.

## Run it locally

Noter ships without an `.env.example`, so create `apps/noter/.env` yourself with the variables the [noter README](https://github.com/MystenLabs/MemWal/tree/main/apps/noter) lists:

- `DATABASE_URL` for PostgreSQL
- The Enoki zkLogin variables listed in [zkLogin environment variables](#zklogin-environment-variables)
- `REDIS_URL` for the single-use sign-in challenge store
- `OPENROUTER_API_KEY`
- `NEXT_PUBLIC_APP_URL`
- The Walrus Memory server URL: `MEMWAL_SERVER_URL`

The following template for `apps/noter/.env` collects the variables named on this page. Replace each placeholder with your own value:

```bash title='apps/noter/.env'
DATABASE_URL=YOUR_POSTGRES_URL
REDIS_URL=YOUR_REDIS_URL
OPENROUTER_API_KEY=YOUR_OPENROUTER_API_KEY
NEXT_PUBLIC_APP_URL=YOUR_APP_URL
# Server-side client URL; defaults to http://localhost:8000 when unset
MEMWAL_SERVER_URL=YOUR_MEMWAL_SERVER_URL
NEXT_PUBLIC_ENOKI_API_KEY=YOUR_ENOKI_API_KEY
NEXT_PUBLIC_GOOGLE_CLIENT_ID=YOUR_GOOGLE_CLIENT_ID
# Defaults to testnet when unset
NEXT_PUBLIC_SUI_NETWORK=YOUR_SUI_NETWORK
NEXT_PUBLIC_MEMWAL_PACKAGE_ID=YOUR_MEMWAL_PACKAGE_ID
NEXT_PUBLIC_MEMWAL_REGISTRY_ID=YOUR_MEMWAL_REGISTRY_ID
# Defaults to http://localhost:9000 when unset
NEXT_PUBLIC_MEMWAL_SERVER_URL=YOUR_PUBLIC_MEMWAL_SERVER_URL
```

With the environment configured, run all three commands from the root of the MemWal repository to install dependencies, create the database tables, and start the app:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/examples/noter.md" target="_blank" className="code-source-link">Source: examples/noter.md</a>

```bash
$ pnpm install
$ pnpm --filter noter db:push
$ pnpm dev:noter
```

The app runs on [localhost:3002](http://localhost:3002).

## How does zkLogin sign-in work in Noter?

Noter signs users in through Enoki zkLogin, which runs client-side in `app/components/enoki-login-card.tsx` and `sui-providers.tsx`. The Enoki wallet only gives the app a Sui address. To prove control of that address, the client signs a server-issued, single-use challenge with its zkLogin key, and the server verifies the signature against the address. Noter stores each challenge in Redis and removes it at verification, so nobody can replay a captured signature. On success, the app registers or looks up the user by Sui address and creates a session in the `wallet_sessions` table with `walletType = "enoki"`.

The auth tRPC router (`package/feature/auth/api/route.ts`) also supports sign-in with a Sui wallet (`connectWallet`) and manual login with a delegate private key and account ID (`connectDelegateKey`).

## Per-request Walrus Memory clients

Noter does not reuse one process-wide client. It creates a new Walrus Memory client for each request, using the delegate key and account ID bound to the authenticated session. It never builds a client from `MEMWAL_PRIVATE_KEY` or `MEMWAL_ACCOUNT_ID` in the server environment. `getMemWalClient` throws `[Walrus Memory] Session has no delegate key` or `[Walrus Memory] Session has no account ID` when either credential is missing, so pass both values from the session on every call.

## Where `getMemWalClient` comes from

`getMemWalClient` comes from the `@/feature/note/lib/pdw-client` module. After it checks both credentials, it calls `createMemWalClient`, which passes the key, the account ID, and a server URL from `MEMWAL_SERVER_URL` to `MemWal.create`. When `MEMWAL_SERVER_URL` is unset, the URL defaults to `http://localhost:8000`.

```ts
export function createMemWalClient(key: string, accountId: string): MemWal {
  return MemWal.create({
    key,
    accountId,
    serverUrl: process.env.MEMWAL_SERVER_URL || "http://localhost:8000",
  });
}
```

## zkLogin environment variables

Noter reads its Enoki zkLogin configuration from these variables:

- `NEXT_PUBLIC_ENOKI_API_KEY`
- `NEXT_PUBLIC_GOOGLE_CLIENT_ID`
- `NEXT_PUBLIC_SUI_NETWORK`, which defaults to `testnet`
- `NEXT_PUBLIC_MEMWAL_PACKAGE_ID`
- `NEXT_PUBLIC_MEMWAL_REGISTRY_ID`
- `NEXT_PUBLIC_MEMWAL_SERVER_URL`, which defaults to `http://localhost:9000`

`NEXT_PUBLIC_MEMWAL_SERVER_URL` and `MEMWAL_SERVER_URL` are separate variables with different defaults. `createMemWalClient` reads only `MEMWAL_SERVER_URL`, so setting `NEXT_PUBLIC_MEMWAL_SERVER_URL` does not change the server URL that the per-request clients use.

## What happens when memory extraction fails?

Memory extraction does not decide whether Noter saves a note. The editor autosaves the note content and plain text through the `note.update` mutation, debounced by 3 seconds, separately from memory detection. The `detectMemories` mutation reads a note that already exists in the database and returns memory data for the client to insert as Lexical nodes. When `extractMemories` fails and returns an empty array, `detectMemoriesForLexical` also returns an empty array. The note stays saved and gains no memory nodes.

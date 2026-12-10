---
title: Example Apps
description: >-
  Short examples showing how each demo app in the Walrus Memory repo uses Walrus Memory,
  including the Playground, Chatbot, Noter, and Researcher integration patterns.
keywords:
  - Walrus Memory
  - example apps
  - demo
  - Playground
  - Chatbot
  - integration patterns
  - Noter
  - Researcher
goal:
  description: Identify which example app matches your integration pattern, clone and run it locally, and use it as a starting point for your own Walrus Memory integration.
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
  - What example apps are included in the Walrus Memory repo?
  - How does the Walrus Memory Chatbot app integrate AI middleware with memory?
  - How do I run the Walrus Memory demo apps locally?
answer: >-
  The Walrus Memory repo includes four demo apps: Playground (full SDK playground), Chatbot
  (AI middleware with persistent memory), Noter (note-to-memory extraction using analyze),
  and Researcher (long-form research memory with session rehydration). After configuring
  each app's environment and database, run them with pnpm dev:app, pnpm dev:chatbot,
  pnpm dev:noter, or pnpm dev:researcher.
---

The repo includes ready-to-run apps in `apps/` that show different Walrus Memory integration patterns. Start here for app-level patterns; [Quick Start](/walrus-memory/sdk/quick-start) and [Walrus Memory Usage](/walrus-memory/sdk/usage/memwal) cover the basic SDK flow.

## How to run the apps locally

Each app needs its own environment file and database setup before it starts; the chatbot, noter, and researcher pages linked under [The demo apps](#the-demo-apps) cover the exact steps, so open the page for the app you want and follow its setup and run instructions first. After configuring an app, run it from the repo root:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/examples/example-apps.md" target="_blank" className="code-source-link">Source: examples/example-apps.md</a>

```bash
$ pnpm dev:app
$ pnpm dev:chatbot
$ pnpm dev:noter
$ pnpm dev:researcher
```

`pnpm dev:app` starts the Playground, `pnpm dev:chatbot` starts the Chatbot, `pnpm dev:noter` starts the Noter, and `pnpm dev:researcher` starts the Researcher.

## [Playground](https://github.com/MystenLabs/MemWal/tree/main/apps/app)

Dashboard, playground, and interactive demo for Walrus Memory. It lives in `apps/app`, which the `pnpm dev:app` command starts.

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/examples/example-apps.md" target="_blank" className="code-source-link">Source: examples/example-apps.md</a>

```ts
const memwal = MemWal.create({
  key: delegateKey,
  accountId: accountObjectId,
  serverUrl,
  namespace,
});

const job = await memwal.remember(rememberText);
await memwal.waitForRememberJob(job.job_id);
await memwal.recall({ query: recallQuery, limit: 5 });
await memwal.analyze(analyzeText);
```

This app covers the full getting-started flow in one place. It signs users in, sets up delegate keys, shows SDK credentials, and includes a live playground for `remember()`, `recall()`, `analyze()`, `restore()`, AI middleware, and manual mode.

## The demo apps

Each demo app has its own page with the integration pattern it shows, the key code, and run instructions:

- **Chatbot:** [An AI chat app](/walrus-memory/examples/chatbot) that wraps its model with the AI middleware, so recall runs before each generation and new context saves automatically.
- **Noter:** [A note-taking app](/walrus-memory/examples/noter) with zkLogin sign-in that turns note content into structured, searchable facts through `analyze`.
- **Researcher:** [A research assistant](/walrus-memory/examples/researcher) that saves each sprint as a structured report and rebuilds context for fresh sessions through recall.

## Set up the repo locally

Use Node.js 22.23.4 (pinned in `.nvmrc`) and pnpm 9.12 or later. You need Rust only for backend services, not for the TypeScript apps. Setup has 2 steps. Complete both before you start any app.

##### Step 1: Install dependencies

Clone the repo and install dependencies from the repo root:

```bash
$ git clone https://github.com/MystenLabs/MemWal.git
$ cd MemWal
$ nvm install
$ nvm use
$ pnpm install
```

If you use a different Node version manager, select the version in `.nvmrc` before installing dependencies.

##### Step 2: Build the SDK

Build the SDK before you start any app, because the apps depend on its compiled output:

```bash
$ pnpm build:sdk
```

For the full setup and troubleshooting steps, see [Run the Repo Locally](https://github.com/MystenLabs/MemWal/blob/dev/docs/contributing/run-repo-locally.md).

## When do you need Rust?

You don't need Rust to run the Playground, Chatbot, Noter, or Researcher if they use a hosted relayer. The Playground's `.env.example` already points at one. The Chatbot and Noter fall back to a local relayer at `http://localhost:8000` when `MEMWAL_SERVER_URL` is unset, and the Researcher's `.env.example` sets that same local URL. Set `MEMWAL_SERVER_URL` to a hosted relayer such as `https://relayer.memory.walrus.xyz` to run them without Rust. The Noter and Researcher send Google sign-in sponsorship requests to a separate variable, `NEXT_PUBLIC_MEMWAL_SERVER_URL`, which defaults to `http://localhost:9000`, so set it as well if you use Google sign-in. You need Rust only when you work on the backend services: the Rust relayer in `services/server` or the indexer in `services/indexer`. Running the relayer locally also requires PostgreSQL with the `pgvector` extension, Sui RPC access, Walrus endpoints, and embedding provider credentials. You start it with `cargo run`.

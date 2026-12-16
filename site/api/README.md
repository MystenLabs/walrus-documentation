# `api/` — Ask AI test function

**Status: test scaffold, not production.** This directory holds a single Vercel
Function, `ask.ts`, used to try out a Vercel-native shape for the docs assistant
(the Kapa replacement) directly inside the docs deployment, before the real
retrieval pipeline (`@sui-docs/assistant`, a private package in
`MystenLabs/docs-data-dashboard`) is shared across repos. The retriever here is a
simple lexical scorer standing in for that pipeline.

## How it fits together

1. **Build-time index.** `src/scripts/build-assistant-index.mjs` runs in the
   `build:prep` chain, reads the committed docs under `content/`, and writes
   `static/assistant-index.json` (served as a normal static asset, git-ignored).
2. **Serverless answer.** `POST /api/ask` loads that index at cold start,
   retrieves the closest passages, asks Claude to answer only from them, keeps
   only citations whose quotes appear in a retrieved passage, and returns JSON.
3. **Shared limits.** Per-IP rate limits and a combined monthly/daily token
   spend cap live in one Upstash Redis, so the ceiling holds across invocations
   (and, in the full design, across the Sui and Walrus deployments).

## Environment

Set these on the Vercel project:

| Variable | Needed | Purpose |
|---|---|---|
| `ANTHROPIC_API_KEY` | required | the model call |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | recommended | rate-limit + spend cap |
| `ASSISTANT_MODEL` | optional | defaults to `claude-opus-5-5` |
| `ASSISTANT_MONTHLY_TOKEN_CAP` / `ASSISTANT_DAILY_TOKEN_CAP` | optional | defaults 30M / 3M |

Without the Upstash variables the function still answers but enforces **no**
limits — fine for a preview, not for production. The spend cap fails **closed**
(refuses when the store can't be read); the rate limiter fails **open**.

## Try it

```bash
curl -s https://<preview-url>/api/ask \
  -H 'content-type: application/json' \
  -d '{"question":"How do I upload a blob to Walrus?"}' | jq
```

## Wiring

- The site's **Ask Walrus AI** widget (`src/client/ask-ai.js`) now calls
  `/api/ask`. The Kapa widget (`widget.kapa.ai`) and its hosted MCP
  (`sui.mcp.kapa.ai`) are removed; the server-card advertises `/api/mcp`.
- This is still a preview test scaffold, not the real pipeline. When
  `@sui-docs/assistant` is published or vendored, `ask.ts`/`mcp.ts` become thin
  wrappers over it and this scaffold is removed.

---
title: "Observability"
description: >-
  Observability guide for production Walrus Memory relayers, covering structured logging, Prometheus metrics, recommended dashboards, alert rules, and APM integration for monitoring the relayer and its external dependencies.
keywords:
  - Walrus Memory
  - Walrus Memory
  - observability
  - Prometheus metrics
  - monitoring
  - logging
  - Grafana
  - alerting
  - request correlation
  - x-request-id
  - TypeScript sidecar
  - structured logs
goal:
  description: Instrument a Walrus Memory relayer with Prometheus metrics, build a Grafana dashboard to track request rates and latency, and configure alerts for production anomalies.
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
  - "What metrics does the Walrus Memory relayer expose?"
  - "How do I monitor a Walrus Memory relayer in production?"
  - "What alerts should I set up for the Walrus Memory relayer?"
answer: >-
  The Walrus Memory relayer exposes Prometheus metrics at /metrics covering HTTP request volume, latency histograms, error counts, rate-limit denials, external service latency, sidecar failures, and PostgreSQL pool stats. Production deployments should use JSON structured logs with request correlation IDs and set up alerts for 5xx rates, latency regressions, Redis degradation, sidecar failures, and database saturation.
---

Production relayers should emit structured logs, scrape Prometheus metrics, and send alerts for the external systems Walrus Memory depends on: PostgreSQL, Redis, Sui RPC, OpenAI-compatible embedding/LLM APIs, Seal, Walrus, and the TypeScript sidecar.

## How does request correlation work?

Every relayer request gets an `x-request-id`.

- If the client sends `x-request-id`, the relayer reuses it.
- If the client sends only `x-correlation-id`, the relayer uses that value.
- If neither is present, the relayer generates a UUID.
- The response includes `x-request-id`.
- Rust logs, internal error `traceId` values, outbound sidecar requests, and sidecar error responses use the same ID.

Use this ID when searching logs across the Rust relayer and TypeScript sidecar.

## How to configure production logs

For production, run with JSON logs:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/observability.md" target="_blank" className="code-source-link">Source: relayer/observability.md</a>

```bash
RUST_LOG=memwal_server=info,tower_http=info
LOG_FORMAT=json
```

Useful fields include:

| Field | Meaning |
| --- | --- |
| `request_id` | Request/correlation ID shared across relayer and sidecar |
| `route` | Low-cardinality route label such as `/api/recall` |
| `method` | HTTP method |
| `status` | HTTP status code |
| `latency_ms` | Request latency in milliseconds |
| `owner`, `namespace` | User and namespace fields on selected route logs |

The relayer avoids logging memory text, recall queries, and ask/analyze prompts. It logs byte or character lengths instead.

## What Prometheus metrics does the relayer expose?

The Rust relayer exposes Prometheus metrics at:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/observability.md" target="_blank" className="code-source-link">Source: relayer/observability.md</a>

```text
GET /metrics
```

The TypeScript sidecar also exposes wallet-specific counters and upload-queue counters at:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/observability.md" target="_blank" className="code-source-link">Source: relayer/observability.md</a>

```text
GET <SIDECAR_URL>/metrics/wallet
GET <SIDECAR_URL>/metrics/uploads
```

`/metrics/uploads` returns `activeWalrusUploads`, `queuedWalrusUploads`, and `walrusUploadLimits` from in-memory counters, with no Sui or Walrus calls.

Core relayer metrics:

| Metric | Labels | Notes |
| --- | --- | --- |
| `memwal_http_requests_total` | `method`, `route`, `status` | Request volume and status mix |
| `memwal_http_request_duration_seconds` | `method`, `route`, `status` | HTTP latency histogram |
| `memwal_http_requests_in_flight` | none | Current in-flight request count |
| `memwal_errors_total` | `kind`, `route` | Application error counts |
| `memwal_rate_limit_denials_total` | `bucket`, `route` | Rate-limit denials |
| `memwal_rate_limit_fallbacks_total` | `scope` | Redis fallback usage |
| `memwal_external_request_duration_seconds` | `service`, `operation`, `status` | OpenAI, Sui RPC, Seal sidecar, Walrus latency |
| `memwal_sidecar_failures_total` | `operation`, `reason` | Sidecar transport and HTTP failures |
| `memwal_db_query_duration_seconds` | `operation`, `status` | PostgreSQL and pgvector query latency |
| `memwal_db_pool_connections` | `state` | PostgreSQL pool `open` and `idle` gauges |

Example Prometheus scrape config:

<a href="https://github.com/MystenLabs/MemWal/blob/dev/docs/relayer/observability.md" target="_blank" className="code-source-link">Source: relayer/observability.md</a>

```yaml
scrape_configs:
  - job_name: memwal-relayer
    metrics_path: /metrics
    static_configs:
      - targets: ["relayer.example.com"]
```

## Which dashboards should you build?

Create panels for:

- HTTP request rate by route and status.
- p50/p95/p99 HTTP latency by route.
- Error rate from `memwal_errors_total` and 5xx statuses.
- Rate-limit denials by bucket.
- External service p95 latency by `service` and `operation`.
- Sidecar failures by operation.
- PostgreSQL query latency and pool open/idle connections.
- Sidecar wallet counters: `walletSubmittedTotal`, `walletLockErrorsTotal`, `walletPermanentFailuresTotal`.

## What alerts should you set up?

| Alert | Suggested Condition |
| --- | --- |
| High 5xx rate | 5xx responses exceed 1% for 5 minutes |
| Route latency regression | p95 `/api/recall` or `/api/remember` latency exceeds the normal SLO for 10 minutes |
| Redis degraded | `memwal_rate_limit_fallbacks_total` increases in production |
| Sidecar unhealthy | `memwal_sidecar_failures_total` increases for Seal or Walrus operations |
| OpenAI latency/errors | External `service="openai"` p95 latency or non-2xx status rate spikes |
| Walrus download/upload failures | External `service="walrus"` or sidecar Walrus failures increase |
| Sui RPC failures | `service="sui_rpc"` transport errors or non-2xx statuses increase |
| DB saturation | PostgreSQL pool open connections near configured max, or idle connections stay at 0 |
| Wallet lock canary | Sidecar `walletLockErrorsTotal` is greater than 0 |
| Permanent wallet failures | Sidecar `walletPermanentFailuresTotal` increases |
| Upload queue saturation | Built in: the relayer polls sidecar `/metrics/uploads` and alerts Slack when `queuedWalrusUploads` stays above `SIDECAR_QUEUE_SATURATION_THRESHOLD` (default 20) for `SIDECAR_QUEUE_SATURATION_CONSECUTIVE` checks (default 4) polled every `SIDECAR_QUEUE_SATURATION_INTERVAL_SECS` (default 30) |

## How to integrate with APM tools

Walrus Memory emits structured logs and Prometheus metrics in vendor-neutral formats. For Datadog, New Relic, Grafana Cloud, or OpenTelemetry Collector based setups:

1. Scrape `/metrics` from the Rust relayer.
2. Collect stdout/stderr logs from both the Rust process and sidecar.
3. Parse JSON logs when `LOG_FORMAT=json`.
4. Treat `request_id` and `traceId` as the correlation key.
5. Scrape or poll sidecar `/metrics/wallet` when the sidecar is reachable from the monitoring agent.

If your APM supports custom spans, map `memwal_external_request_duration_seconds` operations to dependencies:

- `openai / embeddings`
- `openai / chat_completions`
- `sui_rpc / sui_getObject`
- `sidecar / seal_encrypt`
- `sidecar / seal_decrypt_batch`
- `sidecar / walrus_upload`
- `walrus / download_blob`

## How do upload queue saturation alerts work?

The relayer runs the upload queue saturation check itself, not a Prometheus alert rule. On every saturated check, it logs a warning that starts with `sidecar: upload queue saturated` and includes the queued, active, capacity, and consecutive-check counts.

The relayer sends the Slack notification only when you configure Slack alerting for it. Without a Slack client, it skips the notification, and the log warning is the only signal. The relayer sends at most one saturation notification per Sui network per dedup window. If the backlog is still there after the window elapses, it sends another.

The notification advises you to check for a bulk-write burst or to add wallets to `SERVER_SUI_PRIVATE_KEYS`, because upload throughput scales linearly with pool size.

## Metrics endpoint port

The relayer serves `/metrics` on its HTTP port, which the `PORT` environment variable sets. The default is `8000`. If the relayer is not behind a proxy on a standard port, include this port in each scrape target.

## What Seal does in the relayer

Seal is the encryption service that protects memory content. When the relayer stores a memory, it encrypts the content with Seal before uploading the blob to Walrus. During recall, it fetches the matching encrypted blobs from its ciphertext cache, or from Walrus on a cache miss, and decrypts them with Seal in batches. To decrypt, it uses the client's exported Seal session key when the request includes one, and otherwise falls back to the legacy delegate key. The Rust relayer makes these calls through its TypeScript sidecar, which is why Seal latency appears as the `sidecar / seal_encrypt` and `sidecar / seal_decrypt_batch` operations.

## Sidecar metrics format

The sidecar endpoints `/metrics/wallet` and `/metrics/uploads` return JSON objects, not Prometheus text exposition format. A standard Prometheus scrape job cannot read them directly. Instead, poll them with a custom check or an agent that parses JSON.

In `/metrics/wallet`, the `wallet*Total` fields are counters that only increase, so compute deltas between polls. The other fields, such as memory and queued uploads, are point-in-time values. The response also includes wallet balance fields when the sidecar can fetch them. If the balance lookup fails, the sidecar logs a `wallet_balance_metrics_failed` warning and returns the snapshot without balance fields.

---
title: "Unsigned Health Check Rationale"
description: >-
  Design rationale for leaving the Walrus Memory health and version endpoints
  unauthenticated, covering security considerations, load balancer compatibility,
  and rate limiting implications.
keywords:
  - Walrus Memory
  - Walrus Memory
  - health check
  - security
  - unauthenticated endpoint
  - API design
goal:
  description: Explain the deliberate security decision to leave /health and /version unauthenticated, identify what information they expose, and assess whether this is appropriate for your threat model.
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
  - "Why are the Walrus Memory health and version endpoints unauthenticated?"
  - "What information do the Walrus Memory health check endpoints expose?"
  - "How is rate limiting handled for the unsigned health endpoint?"
answer: >-
  The health and version endpoints are intentionally unauthenticated because they expose
  no sensitive information, only service status and version metadata. They must remain
  unsigned for compatibility with standard load balancers and orchestrators like
  Kubernetes that cannot sign requests dynamically. You must handle rate limiting for these public
  routes at the ingress or reverse proxy level.
---

The Walrus Memory health and version endpoints are intentionally unauthenticated. They expose no sensitive information, only service status and version metadata, and they must work with standard load balancers and orchestrators that cannot sign requests dynamically. You handle rate limiting for these public routes at the ingress or reverse proxy level.

## Which endpoints are unsigned?

The following endpoints accept requests without authentication or a signature:

`GET /health` and `GET /version`

## Why are these endpoints unsigned?
The API intentionally leaves the health and version endpoints unauthenticated and unsigned. They do not require a valid Ed25519 signature in headers like the rest of the API.

## What are the security considerations?

1. **No sensitive information:**
   The endpoints return service status, package and API versions, SDK compatibility metadata, feature flags, and documented deprecation notices. They do not expose secrets, environment values, uptime, database state, wallet addresses, or credentials.

2. **Load balancer integration:**
   Standard load balancers, orchestrators (for example, Kubernetes, Railway), and uptime monitoring tools cannot easily sign requests dynamically. Leaving the endpoint public ensures compatibility with external infrastructure components that rely on straightforward HTTP GET probes.

3. **Rate limiting:**
Because it is a public unauthenticated route, it bypasses the standard account-based rate limiter middleware. However, its computational cost is small: `/version` returns static metadata, and `/health` caches its database and sidecar readiness checks for a short time instead of running them on every request. If you require protection against application-layer (layer 7) distributed denial-of-service (DDoS) attacks, handle it at the ingress or frontend reverse proxy level.

## How long `/health` caches readiness checks

`/health` combines sidecar liveness and Postgres write readiness into one cached result with a time to live (TTL) of 2 seconds. Concurrent requests that arrive after the cached value expires share a single probe instead of each starting their own. The Postgres probe times out after 1 second and the sidecar probe after 300 ms, which bounds the handler. `/health` also caches a separate check of whether durable writes land, for 30 seconds. A `/health` response can therefore lag the real state by up to 2 seconds for write readiness and up to 30 seconds for durable writes.

## What is the sidecar that `/health` probes?

The sidecar is a TypeScript process that runs alongside the Rust relayer. It performs Walrus uploads and hosts the Model Context Protocol (MCP) server. Recall requests do not use it. The relayer reaches the sidecar at `SIDECAR_URL` (default `http://localhost:9000`) and authenticates with the `SIDECAR_AUTH_TOKEN` shared secret. The sidecar refuses to start without that secret.

Independently of `/health`, the relayer runs a watchdog against the local sidecar every `SIDECAR_WATCHDOG_INTERVAL_SECS` seconds (default `30`). After `SIDECAR_WATCHDOG_MAX_FAILURES` consecutive failed checks (default `6`), the relayer exits so the platform restarts the container.

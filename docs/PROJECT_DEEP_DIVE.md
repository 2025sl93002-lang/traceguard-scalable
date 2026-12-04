# TraceGuard — Project Deep Dive

> A behavioral security platform that monitors employee activity across connected business applications, detects anomalies in real time, correlates risk signals, and raises alerts for investigation — all with a fully explainable, transparent scoring engine.

---

## Table of Contents

1. [System Overview](#1-system-overview)
2. [All Services & Components](#2-all-services--components)
3. [Message Queue — RabbitMQ](#3-message-queue--rabbitmq)
4. [Circuit Breaker](#4-circuit-breaker)
5. [gRPC — What We Chose Instead & Why](#5-grpc--what-we-chose-instead--why)
6. [Data Flow — End to End](#6-data-flow--end-to-end)
7. [Shared Packages](#7-shared-packages)
8. [Infrastructure & Docker Compose](#8-infrastructure--docker-compose)
9. [Kubernetes — Self-Healing & Orchestration](#9-kubernetes--self-healing--orchestration)
10. [AI Analysis (Anthropic Claude)](#10-ai-analysis-anthropic-claude)
11. [Common Interview / Demo Questions](#11-common-interview--demo-questions)

---

## 1. System Overview

```
  Demo Apps (CRM / HR / Code Repo / Doc Mgmt)
        │  POST /api/v1/events  (HTTP + API key)
        ▼
 ┌──────────────────────┐
 │  Event Ingestion     │  :4001  → saves to ingestion-db (Postgres)
 │  Service             │  → publishes  event.ingested  to RabbitMQ
 └──────────┬───────────┘
            │  RabbitMQ topic exchange  traceguard.events
            ▼
 ┌──────────────────────┐
 │  Behavior Analytics  │  :4002  → consumes event.ingested
 │  Service             │  → builds per-user baseline (z-scores, peer stats)
 │                      │  → runs statistical + rule-based detectors
 └──────────┬───────────┘  → publishes anomaly.detected
            ▼
 ┌──────────────────────┐
 │  Risk Correlation    │  :4003  → consumes anomaly.detected
 │  Service             │  → weights & scores signals (0–100)
 │                      │  → detects suspicious sequences
 │                      │  ⇄ gRPC CheckThreat ──▶ threat-intel (Python :50051)
 └──────────┬───────────┘  → publishes risk.evaluated  (above threshold only)
            ▼
 ┌──────────────────────┐
 │  Alert Investigation │  :4004  → consumes risk.evaluated
 │  Service             │  → creates Alert with evidence timeline
 └──────────────────────┘  → stores in alerts-db (Postgres)
            ▲
            │  HTTP via Circuit Breaker
 ┌──────────────────────┐
 │  Web (Next.js BFF)   │  :3000  → Gateway + Dashboard UI
 │                      │  → aggregates all 4 services
 │                      │  → Claude AI for alert analysis
 └──────────────────────┘
```

---

## 2. All Services & Components

> **Service taxonomy.** The platform has **five backend services** plus the web app. Four of them — `event-ingestion → behavior-analytics → risk-correlation → alert-investigation` — form the **RabbitMQ-decoupled event pipeline**, each a Node/TypeScript service with its own Postgres database. The fifth, `threat-intel`, is a **supporting/enrichment service** (Python/gRPC, no database): it is *not* a pipeline stage but a synchronous dependency that `risk-correlation` queries while scoring. The `web` app is the BFF/gateway + dashboard, not a pipeline service. So: **four pipeline services + one enrichment service + the BFF.**

### 2.1 Event Ingestion Service (`services/event-ingestion` — port 4001)

**What it does:**
Accepts behavioral events from connected applications over REST. It is the single entry point; every downstream service is decoupled from the source apps.

**Key responsibilities:**
- API key authentication (`x-api-key` header; supports multiple keys per tenant)
- Input validation via shared Zod schema (timestamp range checks, field length limits, UUID dedup)
- Rate limiting (express-rate-limit, 1000 req/min default)
- Idempotent save (duplicate `eventId` returns `200 duplicate` without republishing)
- Publishes `event.ingested` to RabbitMQ topic exchange

**Tech stack:** Node.js, Express, TypeScript, `pg` (Postgres pool), `amqplib` (RabbitMQ)

**Database:** `ingestion-db` (Postgres) — stores raw events for audit trail and replay

---

### 2.2 Behavior Analytics Service (`services/behavior-analytics` — port 4002)

**What it does:**
Consumes every ingested event, maintains a per-user behavioral baseline, and runs transparent statistical + rule-based detectors.

**Detectors implemented:**
| Signal Type | Method |
|---|---|
| `FREQUENCY_SPIKE` | z-score of hourly event rate vs. user's rolling mean |
| `OFF_HOURS_ACTIVITY` | Clock-hour vs. user's known active hours |
| `NEW_RESOURCE_ACCESS` | Resource not in user's `knownResources` set |
| `UNUSUAL_SEQUENCE` | Ordered subsequence matching risky pattern library |
| `PEER_DEVIATION` | Total events vs. same-role peer group mean + stddev |
| `VOLUME_ANOMALY` | z-score of session volume |
| `NEW_APPLICATION` | App not in user's `knownApplications` set |
| `REPEATED_LOGIN_FAILURE` | Pattern: `LOGIN_FAILURE × N → LOGIN` |

**Key design decision — pure function detector:**
`detect(event, context)` is a pure function. All inputs (profile snapshot, hourly counts, peer stats, session sequence) are loaded before calling it. This makes it 100% unit-testable with no mocks.

**Idempotency:** Every consumed message is recorded by `messageId` in the event log. Replayed messages are acknowledged without reprocessing.

**Database:** `analytics-db` — behavioral profiles, anomaly signals, event log

---

### 2.3 Risk Correlation Service (`services/risk-correlation` — port 4003)

**What it does:**
Receives `AnomalySignal` messages, re-correlates all signals for the same user+session within a time window, computes a 0–100 risk score, and raises alerts on threshold crossing.

**Scoring engine** (`services/risk-correlation/src/engine.ts`):
```
score = Σ (signal_weight × normalized_signal_score)
      + sequence_correlation_bonus (if 3+ signals match the attack pattern)
```

Signal weights (examples):
- `UNUSUAL_SEQUENCE`: 25 pts
- `VOLUME_ANOMALY`: 20 pts
- `UNAUTHORIZED_ACCESS`: 30 pts
- `FREQUENCY_SPIKE`: 15 pts

**Severity thresholds:**
| Score | Severity |
|---|---|
| ≥ 80 | CRITICAL |
| ≥ 60 | HIGH |
| ≥ 35 | MEDIUM |
| ≥ 15 | LOW |
| < 15 | INFO |

**Alert storm prevention:** Only publishes `risk.evaluated` on first threshold crossing *or* a severity escalation for a session. A second signal in the same active session that doesn't raise the severity level is silently dropped.

**prefetch=1:** Risk signals for a session are processed serially (one at a time) so the alert-escalation de-duplication is deterministic. Horizontal scale still works — multiple service instances compete on the same queue.

**Database:** `risk-db` — signals buffer, risk assessments, processed message IDs

---

### 2.3b Threat-Intel Service (`services/threat-intel` — port 50051, **Python / gRPC**)

**What it does:**
The platform's one **polyglot** service — written in **Python**, not Node — exposing a **gRPC** API. It holds a synthetic threat-intelligence watchlist (compromised user accounts, high-value resources/applications) and answers one synchronous RPC:

```proto
rpc CheckThreat (ThreatQuery) returns (ThreatVerdict);
```

**It is a service, but not a pipeline service.** Unlike the four pipeline microservices, threat-intel consumes no RabbitMQ messages, publishes none, and has **no database** (its watchlist is held in memory). It sits *beside* the pipeline as a **supporting/enrichment service** — a synchronous gRPC dependency that `risk-correlation` calls mid-scoring. Think of it as a library that happens to run as a separate, independently deployable, independently scalable process in another language.

**Why it exists:** `risk-correlation` calls it **synchronously while scoring** — the risk score can't be finalized until the threat verdict is known. That "caller needs an answer before proceeding" shape is exactly where gRPC fits and a message queue does not (see Section 5).

**Transparent matching:** a hit against the watchlist (e.g. `acme:mallory` flagged compromised) returns `{ onWatchlist, threatScore, reasons[] }`. The score becomes a `THREAT_INTEL_MATCH` risk factor whose every point traces back to a named list entry — no ML, no opaque numbers.

**Tech stack:** Python 3.12, `grpcio`, `grpcio-health-checking` (standard gRPC health probe for Docker). Zero shared code with the Node services — the only contract between them is the Protobuf file.

**Resilience:** the Node client wraps the gRPC call in a **circuit breaker** (reused from `@traceguard/shared-utils`). If threat-intel is slow or down, the breaker opens and risk scoring continues with an empty verdict — enrichment is additive, never on the critical path.

---

### 2.4 Alert Investigation Service (`services/alert-investigation` — port 4004)

**What it does:**
Consumes `risk.evaluated` messages and materialises a full `Alert` object — the human-facing incident record.

**Alert structure:**
- `title`, `reason`, `severity`, `riskScore` — directly from the risk assessment
- `timeline` — ordered list of `AlertTimelineEntry` items (one per anomaly signal explanation)
- `evidence` — full risk factors and sequence for drill-down
- `status` — lifecycle: `NEW → INVESTIGATING → CONFIRMED / FALSE_POSITIVE / RESOLVED`

**API endpoints (gateway-facing):**
- `GET /api/v1/alerts` — paginated list with filters (status, severity, userId)
- `GET /api/v1/alerts/:id` — full alert with timeline
- `PATCH /api/v1/alerts/:id/status` — investigator actions (status update + comment)
- `POST /api/v1/alerts/:id/feedback` — mark false-positive with reason

**Database:** `alerts-db` — alerts, timeline entries, processed message IDs

---

### 2.5 Web / Dashboard (`apps/web` — port 3000)

**What it does:**
A Next.js 14 (App Router) application acting as both the **BFF Gateway** and the **investigator dashboard**.

**BFF Gateway (server-side only):**
- All four microservice URLs are environment variables — the browser never calls them directly
- Next.js API routes under `/api/gateway/*` proxy and aggregate calls
- The alert service is called through a **circuit breaker** (see Section 4)
- Request timeout of 3 s per call (configurable via `GATEWAY_TIMEOUT_MS`)

**Dashboard pages:**
| Page | What it shows |
|---|---|
| `/` | Live stats (events ingested, anomalies, active alerts) |
| `/alerts` | Alert list with severity badges, quick-filter |
| `/alerts/[id]` | Full alert detail + timeline + AI analysis |
| `/users` | Per-user event and anomaly history |
| `/events` | Raw event feed from ingestion service |
| `/system` | Live health of all 4 services + circuit breaker state |
| `/workspace` | GitHub commit feed (webhook integration) |
| `/settings` | Demo scenario triggers |

**AI Analysis:** Calls Anthropic Claude (`claude-opus-5-5` default) to narrate alert evidence in plain English. Falls back to a deterministic local analyser when no API key is configured.

---

### 2.6 Demo App (`demo-app`)

A minimal Express server that simulates the four connected business applications (CRM, HR, Code Repo, Doc Management). Sends HTTP events to the ingestion service to populate demo data without needing real integrations.

---

## 3. Message Queue — RabbitMQ

### Why a message queue?

The four pipeline stages (ingest → analytics → risk → alert) need to be **decoupled**. If we used direct HTTP calls:
- A slow analytics service would block the ingestion response
- A crashed risk service would lose signals forever
- Scaling one stage would require coordinating all callers

RabbitMQ gives us **asynchronous, durable, at-least-once delivery** between stages.

### Where it is used

```
event-ingestion  ──publishes──▶  event.ingested   ──▶  behavior-analytics (consumes)
behavior-analytics ──publishes──▶  anomaly.detected ──▶  risk-correlation (consumes)
risk-correlation ──publishes──▶  risk.evaluated   ──▶  alert-investigation (consumes)
```

All three are **fire-and-forget from the publisher's perspective** — the exchange delivers to all bound queues.

### How it works (implementation)

**Exchange topology** (defined in `packages/shared-contracts/src/index.ts`):
```
Exchange:    traceguard.events       (type: topic, durable)
DL Exchange: traceguard.events.dlx   (dead-letter, durable)
DLQ:         traceguard.events.dead  (catch-all dead-letter queue)

Queues:
  analytics.event-ingested   binds event.ingested
  risk.anomaly-detected      binds anomaly.detected
  alert.risk-evaluated       binds risk.evaluated
```

All queues and messages are **durable** — they survive a RabbitMQ restart.

**Envelope format** (every message is wrapped):
```json
{
  "messageId": "<uuid>",
  "type": "EventIngested",
  "version": "1.0",
  "correlationId": "<uuid threaded from HTTP request>",
  "occurredAt": "<ISO-8601>",
  "payload": { ...domain object }
}
```

**Retry with exponential backoff** (in `packages/shared-utils/src/messaging.ts`):
```
Attempt 1 failure  →  wait 1 s  →  retry
Attempt 2 failure  →  wait 5 s  →  retry
Attempt 3 failure  →  wait 15 s →  retry
Attempt 4 failure  →  wait 30 s →  retry
Attempt 5 failure  →  nack  →  routed to DLQ
```

The retry is implemented by re-publishing with an incremented `x-attempt` header and manually ack-ing the original message, then sleeping. This avoids RabbitMQ's native TTL/DLX retry (which requires a plugin) and works with any broker version.

**Consumer idempotency:**
Every consumer (analytics, risk, alert) records `messageId` on first processing. If the same message arrives again (broker retry, network hiccup), `markProcessed` returns `false` and the handler is skipped. This makes the pipeline **exactly-once** at the application level.

**Automatic reconnect:**
The `Broker` class listens to the AMQP connection `close` event and re-establishes the connection + all consumers after 2 s. The service's `/health` endpoint reports broker connectivity so the gateway can detect degraded state.

**Key file:** [packages/shared-utils/src/messaging.ts](../packages/shared-utils/src/messaging.ts)

---

## 4. Circuit Breaker

### Why a circuit breaker?

The dashboard gateway calls four downstream services. If the alert service is slow or down, without protection every dashboard request would wait 3 s (the HTTP timeout) before failing. Under load this:
- Exhausts the Node.js event loop with pending promises
- Makes the whole dashboard feel broken, even though only one service is down
- Cascades — a slow dependency makes the BFF slow, which makes the browser slow

A circuit breaker **fails fast** when a dependency is unhealthy, letting the UI degrade gracefully with cached/fallback data instead of hanging.

### Where it is used

**Two circuit breakers are deployed:**

1. **`gateway->alert-service`** — guards the Next.js BFF → alert-investigation dependency (the most UI-critical downstream). A module-level singleton in `apps/web/src/lib/gateway.ts`.
2. **`risk->threat-intel`** — guards the `risk-correlation` → **gRPC** threat-intel call (a real synchronous service-to-service dependency). Lives in `services/risk-correlation/src/threat-client.ts`. This is the textbook case: an inter-service RPC that must not cascade a failure back up the pipeline.

```
Web (Next.js BFF)                 Risk Correlation (Node)
      │                                 │
      │  alertFetch()                   │  checkThreat()  (gRPC)
      ▼                                 ▼
  alertBreaker                     threatBreaker
      │                                 │
      ├─ CLOSED  → call passes through (normal)
      ├─ OPEN    → call returns fallback immediately (no network round-trip)
      └─ HALF_OPEN → one trial call; success → CLOSED, failure → OPEN
```

For `risk->threat-intel` the fallback is an **empty verdict** — risk scoring continues without the threat factor, so a threat-intel outage degrades enrichment gracefully instead of stalling the pipeline.

### How it works (state machine)

**CLOSED (healthy):**
Calls pass through. Each failure increments a consecutive-failure counter. When `failureThreshold` (default: 5) consecutive failures are reached, the circuit **opens**.

**OPEN (tripped):**
All calls **short-circuit immediately** — `alertFetch` returns the fallback value with `{ degraded: true }`. The UI renders with a "degraded" badge but doesn't hang. After `openDurationMs` (default: 15 s), the circuit moves to HALF_OPEN.

**HALF_OPEN (recovery probe):**
A single trial call is allowed through. If it succeeds, the success counter increments. After `halfOpenRecoveryAttempts` (default: 2) successes, the circuit **closes**. Any failure immediately re-opens it.

**Per-call timeout:**
Every call wrapped by the breaker has an independent `timeoutMs` (default: 3 s). A timeout counts as a failure.

```
Default config (all overridable via env):
  CB_FAILURE_THRESHOLD=5
  CB_TIMEOUT_MS=3000
  CB_OPEN_MS=15000
  CB_HALF_OPEN_ATTEMPTS=2
```

**Key file:** [packages/shared-utils/src/circuit-breaker.ts](../packages/shared-utils/src/circuit-breaker.ts)

**Usage in gateway:**
```typescript
// apps/web/src/lib/gateway.ts
export async function alertFetch<T>(path, fallback, init) {
  return alertBreaker.execute(
    () => serviceFetch('alerts', path, init),
    () => ({ ...fallback, degraded: true }),  // fallback when OPEN
  );
}
```

**Observability:**
`GET /api/gateway/health` returns the breaker snapshot:
```json
{
  "name": "gateway->alert-service",
  "state": "CLOSED",
  "consecutiveFailures": 0,
  "openedCount": 2,
  "lastStateChange": "2024-01-15T10:30:00Z"
}
```
This is visible on the `/system` page of the dashboard.

---

## 5. gRPC — Where & Why We Use It

### Where gRPC is used

`risk-correlation` (Node client) calls the `threat-intel` service (Python server) over gRPC, synchronously, in the middle of scoring:

```
Risk Correlation (Node)  ──gRPC CheckThreat──▶  threat-intel (Python :50051)
         │                                              │
         │  ThreatQuery{userId, role, apps, resources}  │
         │ ◀──ThreatVerdict{onWatchlist, score, reasons}│
         ▼
   fold verdict into the risk score as a THREAT_INTEL_MATCH factor
```

The contract is a single Protobuf file, [`packages/proto/threat_intel.proto`](../packages/proto/threat_intel.proto), consumed by **both** languages — Python generates stubs at build time (`grpc_tools.protoc`); Node loads the `.proto` at runtime via `@grpc/proto-loader` (no codegen step).

### Why gRPC here (and not a message queue)

This call is the one place in the system where the caller **needs an answer before it can continue**. The risk score is incomplete until the threat verdict is known — it is not fire-and-forget work that can be handed off asynchronously. That is precisely the shape gRPC is built for:

- **Synchronous request/response** — `evaluateRisk` blocks on the verdict.
- **Typed, cross-language contract** — Node ↔ Python agree via Protobuf, not hand-written JSON.
- **Low latency, binary HTTP/2** — a sub-millisecond watchlist lookup.

A RabbitMQ message would be the *wrong* tool: there is no one to deliver the answer back to, and the score would have to be published incomplete and then amended — far more complex than a blocking call.

### Why the rest of the pipeline is NOT gRPC

The four pipeline stages (`ingest → analytics → risk → alert`) are deliberately **async over RabbitMQ**, because there each stage does heavy independent work and the producer does not need the result:
- A slow/crashed downstream must not block or break the upstream.
- Signals must survive restarts (durable queues).
- We want fan-out (future consumers of `risk.evaluated` without touching the publisher).

So the system uses **the right transport for each interaction**: RabbitMQ for async decoupled pipeline hops, gRPC for the one synchronous enrichment lookup, and HTTP REST for the BFF→service dashboard reads (latency-tolerant, simple).

### Resilience

The gRPC call is wrapped in a **circuit breaker** (`risk->threat-intel`, Section 4). If threat-intel is slow or down, the breaker opens and the call returns an empty verdict, so risk scoring keeps working without the threat factor — enrichment is additive, never a hard dependency.

---

## 6. Data Flow — End to End

### Happy path: a suspicious login-then-export

```
1. Demo CRM app  →  POST /api/v1/events  (LOGIN event, x-api-key: demo-key-crm)
   Event Ingestion saves to ingestion-db, publishes event.ingested to RabbitMQ.

2. Behavior Analytics consumes event.ingested.
   Loads user's profile (or cold-starts one).
   Runs detectors — no anomaly yet (just a login).
   Updates profile baseline.

3. Same user  →  POST /api/v1/events  (PERMISSION_CHANGE event)
   Analytics detects PERMISSION_CHANGE signal (score 0.9).
   Publishes anomaly.detected.

4. Same user  →  POST /api/v1/events  (DATA_EXPORT event at 2 AM)
   Analytics detects OFF_HOURS_ACTIVITY + UNUSUAL_SEQUENCE (matches LOGIN→PERMISSION_CHANGE→DATA_EXPORT pattern).
   Publishes two anomaly.detected messages.

5. Risk Correlation consumes all three anomaly signals.
   Scores: PERMISSION_CHANGE(18) + OFF_HOURS_ACTIVITY(10) + UNUSUAL_SEQUENCE(25) + sequence_bonus(10) = 63 → HIGH
   First time above threshold → publishes risk.evaluated.

6. Alert Investigation consumes risk.evaluated.
   Creates Alert: severity=HIGH, riskScore=63, timeline has 3 signal entries.
   Status: NEW.

7. Dashboard user opens /alerts.
   Web BFF calls alert-service through circuit breaker.
   Circuit is CLOSED → call succeeds → alert list rendered.

8. Investigator clicks alert → /alerts/:id.
   BFF calls Claude API with structured evidence.
   Claude returns: pattern + reason + investigation steps.
   Analyst reads AI narrative + raw evidence timeline.

9. Analyst marks alert CONFIRMED or FALSE_POSITIVE.
   PATCH /api/v1/alerts/:id/status → stored in alerts-db.
```

---

## 7. Shared Packages

| Package | Purpose |
|---|---|
| `@traceguard/shared-types` | TypeScript interfaces only — `BehavioralEvent`, `AnomalySignal`, `RiskAssessment`, `Alert`. No runtime code. |
| `@traceguard/shared-contracts` | Zod validation schemas + RabbitMQ topology constants. Single source of truth for queue names, routing keys, exchange names. |
| `@traceguard/shared-utils` | `Broker` (RabbitMQ wrapper), `CircuitBreaker`, `createLogger` (pino), `createPool`/`runMigrations` (pg), `createApp`/`finalizeApp` (Express helpers), `installGracefulShutdown`. |

**Why shared-contracts matters:**
Every service imports `MESSAGING.queues.analytics`, `MESSAGING.routingKeys.eventIngested`, etc. from the same file. If a queue name typo exists, it exists in one place and is caught at TypeScript compile time, not at runtime when a consumer binds to the wrong queue.

---

## 8. Infrastructure & Docker Compose

```
docker compose up --build
```

**Services spun up:**

| Container | Image | Port | Role |
|---|---|---|---|
| `rabbitmq` | rabbitmq:4.0-management | 5672 / 15672 | AMQP broker + Management UI |
| `ingestion-db` | postgres:16.6-alpine | 5433 | Event store |
| `analytics-db` | postgres:16.6-alpine | 5434 | Profiles + signals |
| `risk-db` | postgres:16.6-alpine | 5435 | Assessments |
| `alerts-db` | postgres:16.6-alpine | 5436 | Alerts |
| `threat-intel` | traceguard/threat-intel | 50051 | **Python gRPC** threat watchlist |
| `event-ingestion` | traceguard/event-ingestion | 4001 | Ingestion service |
| `behavior-analytics` | traceguard/behavior-analytics | 4002 | Analytics service |
| `risk-correlation` | traceguard/risk-correlation | 4003 | Risk service |
| `alert-investigation` | traceguard/alert-investigation | 4004 | Alert service |
| `web` | traceguard/web | 3000 | Dashboard + BFF |

**Health checks:** Every Postgres container has a `pg_isready` health check. RabbitMQ has `rabbitmq-diagnostics ping`. Services use `depends_on: { condition: service_healthy }` so they never start before their dependencies are ready.

**Networking:** All containers share a single bridge network `traceguard`. Services communicate by container name (e.g. `http://event-ingestion:4001`). The web container adds `host.docker.internal:host-gateway` to reach the host machine (for local Claude API calls).

---

## 9. Kubernetes — Self-Healing & Orchestration

Docker Compose restarts a crashed container (`restart: unless-stopped`), but that is the extent of its healing. Kubernetes adds a true **control loop**: you declare the *desired state* (e.g. "1 replica of `event-ingestion`") and controllers continuously reconcile reality back to it. This is where **self-healing** is a first-class, demonstrable behaviour — a deleted or dead pod is recreated with no human action and no scripted restart.

The manifests live in [`infrastructure/kubernetes/`](../infrastructure/kubernetes/) and run on a local **kind** (Kubernetes-in-Docker) cluster. Service and Deployment names deliberately match the Docker Compose DNS names (`event-ingestion`, `ingestion-db`, `rabbitmq`, …), so the BFF's `EVENT_INGESTION_URL=http://event-ingestion:4001` resolves identically via Kubernetes Service DNS — **no application code changes**.

### The three self-healing mechanisms

| Mechanism | Manifest field | Recovers from | How you observe it |
|---|---|---|---|
| **ReplicaSet reconciliation** | `kind: Deployment` + `replicas` | A pod is deleted, OOM-killed, or its node dies | The Deployment's ReplicaSet immediately creates a replacement pod to restore the desired replica count — **new pod name, reset age** |
| **Liveness probe** | `livenessProbe` → `GET /health` | A process that is alive but **hung** (stops answering health) | The kubelet restarts the container *in place*; `RESTARTS` increments, pod name unchanged |
| **Readiness probe** | `readinessProbe` → `GET /ready` | A pod still booting, migrations not done, DB/broker not yet connected | The pod is held **out of the Service endpoints** until `/ready` returns 200, so traffic never reaches an unhealthy pod |

These reuse endpoints the services already expose — `/health` and `/ready` from `createApp()` in [`packages/shared-utils/src/http.ts`](../packages/shared-utils/src/http.ts) (the same checks the Compose healthchecks use), threat-intel's gRPC probe ([`services/threat-intel/health_check.py`](../services/threat-intel/health_check.py)), Postgres `pg_isready`, and RabbitMQ `rabbitmq-diagnostics ping`.

### Probe configuration

App services (Node): liveness `GET /health` every 15 s (`failureThreshold: 3`), readiness `GET /ready` every 10 s, `initialDelaySeconds: 15` to allow startup migrations (which themselves retry via `withRetry()` in [`packages/shared-utils/src/pg.ts`](../packages/shared-utils/src/pg.ts)). Postgres uses an `exec pg_isready`; RabbitMQ uses `exec rabbitmq-diagnostics -q ping` (liveness) + tcpSocket (readiness); threat-intel uses `exec python health_check.py` (the gRPC health RPC) + tcpSocket.

### Where self-healing sits among the resilience layers

Each layer heals a different kind of failure — they compose rather than overlap:

```
Kubernetes (ReplicaSet + probes)  →  process / pod lifecycle   (pod dies or hangs → recreated / restarted)
Circuit breaker (Section 4)       →  synchronous dependency    (downstream slow/down → fail fast, degrade)
RabbitMQ retry + DLQ (Section 3)  →  async message delivery    (handler fails → backoff retry → dead-letter)
Graceful shutdown (shared-utils)  →  clean termination         (SIGTERM → drain server → close pool/broker)
Postgres withRetry (shared-utils) →  dependency-not-ready-yet  (DB down at boot → retry up to 60 s)
```

### The demo

```bash
docker compose build              # ensure images exist (once)
./scripts/k8s-up.sh               # install kind if needed, create cluster, load images, deploy
./scripts/k8s-selfheal-demo.sh    # delete a pod and watch Kubernetes recreate it
./scripts/k8s-down.sh             # tear down
```

The demo script captures the target pod name, deletes it, and watches the replacement go `ContainerCreating → Running → Ready`, then prints the controller events (`Killing` the old pod, `SuccessfulCreate` of the new one by the ReplicaSet) as proof. Manually:

```bash
kubectl get pods -n traceguard                            # all 1/1 Running
kubectl delete pod -l app=event-ingestion -n traceguard
kubectl get pods -n traceguard -w                         # new pod appears and becomes Ready
```

**Notes:** Storage is ephemeral (`emptyDir`) — a recreated DB pod starts empty and services re-run migrations on boot, so the stack recovers on its own. `imagePullPolicy: IfNotPresent` plus `kind load docker-image` means the cluster uses the locally built images (no registry). Single replica per service keeps the demo legible; bump `replicas` to show rolling resilience. Compose and kind both bind host ports 3000/15672, so run only one at a time.

---

## 10. AI Analysis (Anthropic Claude)

**Location:** `apps/web/src/lib/ai.ts`

**Trigger:** Analyst clicks "AI Analysis" on an alert detail page.

**What is sent to Claude:**
```
Alert: HIGH behavioral risk for alice@acme.com
Severity: HIGH (risk score 63/100)
User: alice@acme.com (role: engineer)
Applications: crm-demo

Contributing risk factors:
- UNUSUAL_SEQUENCE: login → privilege change → data export (weight +25)
- PERMISSION_CHANGE: role elevation outside normal process (weight +20)
- OFF_HOURS_ACTIVITY: activity at 02:14 outside known hours 09–18 (weight +10)

Evidence timeline:
- [SIGNAL] Permission change detected at 02:10
- [SIGNAL] Data export at 02:14, 3× above baseline volume
```

**Claude returns structured JSON:**
```json
{
  "pattern": "...",
  "reason": "...",
  "steps": ["Step 1", "Step 2", "Step 3"]
}
```

**Offline fallback:** If `ANTHROPIC_API_KEY` is not set, `localAnalysis()` builds the same structure deterministically from the signal types. The UI shows `provider: local` vs `provider: claude`.

**Supported gateway:** `ANTHROPIC_BASE_URL` lets the app route through a corporate Anthropic-compatible proxy without code changes.

---

## 11. Common Interview / Demo Questions

**Q: Why RabbitMQ instead of Kafka?**
For this scale (a demo platform with <1k events/sec), Kafka's operational overhead (ZooKeeper/KRaft, partition management, offset tracking) is unnecessary. RabbitMQ gives us at-least-once delivery, dead-letter queues, and management UI with one container. If event volume grew to millions/day, Kafka's append-only log and consumer group replay would become compelling.

**Q: Do the microservices use different tech stacks?**
Mostly one stack, with one deliberate exception. The four pipeline services (`event-ingestion`, `behavior-analytics`, `risk-correlation`, `alert-investigation`) and the `web` BFF are all Node.js + TypeScript + Express — a homogeneous monorepo, which keeps shared code (types, contracts, the `Broker` and `CircuitBreaker` utilities) trivial to reuse. The **`threat-intel` service is Python**, communicating over **gRPC**. That polyglot boundary is intentional: it demonstrates that services agree on a language-neutral **Protobuf contract**, not shared source, so any service could be rewritten in any language without touching the others.

**Q: Where do you use gRPC, and why there specifically?**
`risk-correlation` → `threat-intel`, synchronously, during scoring. The risk score can't be finalized until the threat verdict comes back, so the caller genuinely needs a blocking request/response — exactly gRPC's shape. The rest of the pipeline is async over RabbitMQ because there the producer doesn't need the result and must not be blocked by a slow downstream. The system uses the right transport per interaction: gRPC for the one synchronous lookup, RabbitMQ for async pipeline hops, REST for dashboard reads. See Section 5.

**Q: Why two circuit breakers, and on those two calls?**
Both guard synchronous calls whose failure would otherwise cascade. `gateway->alert-service` protects the UI-critical BFF→alert read (the main alert list page). `risk->threat-intel` protects the inter-service gRPC call so a threat-intel outage degrades enrichment (empty verdict) instead of stalling the scoring pipeline. The async RabbitMQ hops don't need a breaker — they already fail-and-retry independently via the queue.

**Q: How is exactly-once processing achieved without a distributed transaction?**
Each consumer does an idempotent DB upsert of `messageId` as the first action in its handler. `markProcessed` returns `true` only on the first insert (using `ON CONFLICT DO NOTHING`). If the same message arrives again (broker retry after a failed ack), the handler returns early. The DB write of the domain object (profile update, risk assessment, alert creation) happens after `markProcessed`, so it only runs once.

**Q: What happens if the analytics service crashes mid-message?**
The AMQP channel uses **manual acks**. The broker only marks a message consumed when the handler calls `ch.ack(msg)`. If the service crashes before acking, the broker re-delivers the message to the next available consumer (or the same instance after restart). The `markProcessed` check then makes the handler idempotent.

**Q: How does the risk service prevent alert storms?**
It tracks the highest severity already alerted for each `userId+sessionId`. A new risk assessment only triggers `risk.evaluated` if the new severity rank is strictly greater than the previously alerted rank. A second `HIGH` assessment on the same active session is silently dropped.

**Q: How does the circuit breaker help in a demo?**
You can stop the `alert-investigation` container while the dashboard is open. Within 5 failed requests, the breaker opens. The `/alerts` page immediately shows a "degraded" banner instead of hanging. After the container restarts, the breaker closes automatically. This is a live demonstration of resilience without any code change.

**Q: How do you demonstrate self-healing, and how is it different from Docker Compose's `restart`?**
Compose's `restart: unless-stopped` only relaunches a container that *exits*. Kubernetes runs a continuous reconciliation loop against a declared desired state, so it heals cases Compose can't. The headline demo: `kubectl delete pod -l app=event-ingestion -n traceguard` — the pod is gone, yet seconds later a **new** pod (new name, reset age) is Running, because the Deployment's ReplicaSet reconciles the replica count back to 1. `kubectl get events` shows `Killing` the old pod and `SuccessfulCreate` of the new one. Run `./scripts/k8s-selfheal-demo.sh` to script the whole thing. See Section 9.

**Q: What's the difference between a liveness and a readiness probe, and what does each recover from?**
Both are declared on every workload. **Liveness** (`GET /health`) answers "is this container healthy?" — if it fails `failureThreshold` times the kubelet *restarts the container in place* (same pod name, `RESTARTS` increments), healing a process that is alive but hung. **Readiness** (`GET /ready`) answers "can this pod receive traffic *right now*?" — a failing pod is pulled from the Service's endpoints but **not** restarted, so a pod still running migrations or waiting on RabbitMQ never gets traffic until it's genuinely ready. Liveness heals; readiness protects.

**Q: If storage is ephemeral, how does the stack survive a database pod restart?**
The Kubernetes demo uses `emptyDir`, so a recreated DB pod starts empty. Each service re-runs its migrations on boot via `withRetry()` (up to 60 s of retries while the DB comes up), and the message pipeline is durable in RabbitMQ independently, so the services reconnect and resume on their own. For a production deployment you would swap `emptyDir` for a `PersistentVolumeClaim` (or a StatefulSet) so data outlives the pod.

**Q: Why did the Service/Deployment names have to match the Docker Compose names?**
Because the application resolves downstream services by DNS name (`http://event-ingestion:4001`, `amqp://…@rabbitmq:5672`). Kubernetes gives every Service a DNS name equal to its `metadata.name` within the namespace. By naming the K8s Services identically to the Compose services, the exact same env-var URLs work in both environments — the move to Kubernetes required **zero application code changes**.

**Q: What is the correlation ID?**
A UUID generated per inbound HTTP request at the ingestion service. It is stamped on the `BehavioralEvent`, carried in every RabbitMQ envelope (`correlationId`), and propagated through every downstream publish. This lets you trace a single user action from the ingestion log → anomaly signal → risk assessment → alert in one grep.

**Q: How is the scoring engine "transparent"?**
Every point in the final 0–100 risk score traces back to a named signal type, a documented weight, and a human-readable explanation. There is no black-box ML model. A `RiskFactor` object records `signalType`, `weight`, `contribution`, and `description` for every contributing signal, and these appear verbatim in the alert's evidence tab on the dashboard.

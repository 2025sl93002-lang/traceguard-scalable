# TraceGuard — AI Behavioral Security Intelligence Platform

> BITS Pilani WILP · Scalable Services Assignment-2

TraceGuard is a plug-and-play behavioral security platform. It ingests security-relevant
user activity from connected applications, learns per-user and peer-group baselines,
detects anomalies with **transparent statistical methods** (no paid AI API required),
correlates signals into explainable risk, and manages the investigation lifecycle.

> An alert means *activity warrants investigation* — never a determination of guilt,
> intent, or personality. TraceGuard analyzes observable behavior only.

---

## Architecture at a glance

Four autonomous backend microservices (each with its own database, API, and Dockerfile),
plus a Next.js frontend that doubles as the API gateway/BFF. Services are loosely coupled:
synchronous REST where an immediate answer is needed, asynchronous RabbitMQ for the event
pipeline.

```
                         ┌───────────────────────────┐
  Browser ───────────────▶  Next.js  (frontend + BFF) │  :3000
                         └───────────┬───────────────┘
                     REST (timeouts, │ circuit breaker, fallback)
            ┌────────────────────────┼─────────────────────────┐
            ▼                        ▼                          ▼
  ┌───────────────┐       ┌───────────────────┐      ┌────────────────────┐
  │ Event         │       │ Behavior          │      │ Alert &            │
  │ Ingestion     │       │ Analytics         │      │ Investigation      │
  │ :4001         │       │ :4002             │      │ :4004              │
  └──────┬────────┘       └─────────┬─────────┘      └─────────┬──────────┘
         │ ingestion_db             │ analytics_db             │ alerts_db
         │                          │                          │
         │   event.ingested         │   anomaly.detected       │  risk.evaluated
         └──────────▶ RabbitMQ ◀────┴───────▶ Risk ───▶ RabbitMQ ──────────┘
                     (topic exchange)         Correlation :4003 / risk_db
```

Pipeline: **Event Ingestion → Analytics → Risk Correlation → Alert & Investigation**,
decoupled end-to-end by RabbitMQ (durable queues, persistent messages, DLQ, retries).

### Services

| Service | Port | Database | Responsibility |
|---|---|---|---|
| Event Ingestion | 4001 | `ingestion_db` | Receive, validate, normalize, dedupe, publish events |
| Behavior Analytics | 4002 | `analytics_db` | Baselines + statistical anomaly detection |
| Risk Correlation | 4003 | `risk_db` | Correlate signals into explainable risk scores |
| Alert & Investigation | 4004 | `alerts_db` | Alert lifecycle, evidence, analyst feedback |

---

## Project structure

```
traceguard/
├── apps/web/                  Next.js frontend + API gateway/BFF
├── services/
│   ├── event-ingestion/
│   ├── behavior-analytics/
│   ├── risk-correlation/
│   └── alert-investigation/
├── packages/
│   ├── shared-types/          Domain TS types + event schema version
│   ├── shared-contracts/      zod validation + RabbitMQ topology
│   └── shared-utils/          logger, config, HTTP app, circuit breaker, shutdown
├── infrastructure/
│   ├── docker/                (compose at repo root)
│   ├── kubernetes/            manifests + kind config for the self-healing demo
│   └── rabbitmq/
├── docs/                      assignment report, demo script, presentation outline
├── docker-compose.yml
├── .env.example
└── package.json               pnpm workspace root
```

---

## Prerequisites

- Node.js ≥ 22 and pnpm ≥ 11 (for local dev)
- Docker + Docker Compose (for the one-command stack)

## Local development (without Docker)

```bash
pnpm install
pnpm dev          # runs all services + the web app in parallel
```

| Component | URL |
|---|---|
| Dashboard | http://localhost:3000 |
| Event Ingestion | http://localhost:4001/health |
| Behavior Analytics | http://localhost:4002/health |
| Risk Correlation | http://localhost:4003/health |
| Alert & Investigation | http://localhost:4004/health |

## One-command stack (Docker)

```bash
cp .env.example .env
docker compose up --build
```

| Component | URL |
|---|---|
| Dashboard | http://localhost:3000 |
| RabbitMQ management | http://localhost:15672 (traceguard / traceguard) |
| Services | http://localhost:4001–4004/health |

Shutdown: `docker compose down` (add `-v` to drop the database/broker volumes).

---

## Kubernetes self-healing demo

Run the whole stack on a local **kind** cluster and demonstrate self-healing —
delete a pod and watch Kubernetes recreate it automatically (ReplicaSet
reconciliation), plus liveness/readiness probes wired to each service's
`/health` and `/ready` endpoints.

```bash
docker compose build          # ensure images exist (once)
./scripts/k8s-up.sh           # install kind if needed, create cluster, deploy
./scripts/k8s-selfheal-demo.sh  # kill a pod, watch it come back
./scripts/k8s-down.sh         # tear down
```

Manifests, probe details, and the full demo walkthrough live in
[`infrastructure/kubernetes/`](infrastructure/kubernetes/README.md).

---

## Verify / test

```bash
pnpm typecheck        # strict TypeScript across the workspace
pnpm test             # unit tests (circuit breaker, risk engine)

# Health checks
curl -s localhost:4001/health | jq

# Ingest an event (Event Ingestion requires an API key)
curl -s -X POST localhost:4001/api/v1/events \
  -H 'content-type: application/json' -H 'x-api-key: demo-key-crm' \
  -d '{"timestamp":"'"$(date -u +%Y-%m-%dT%H:%M:%SZ)"'","applicationId":"crm-demo","userId":"user-104","userRole":"sales","sessionId":"s-1","eventType":"DATA_EXPORT","action":"export","resource":"customer_records","resourceType":"customer","source":"application","metadata":{"recordCount":850}}' | jq
```

---

## Implementation status

**Phase 1 — Foundation (complete):** monorepo, shared contracts, four service skeletons
with working `/health` + documented APIs (in-memory stores), Next.js dashboard shell
(Overview, System/Health, Integrations + page routes), circuit breaker, Docker Compose
with 4 Postgres DBs + RabbitMQ, unit tests.

Next: **Phase 2 — Backend Services** (Postgres persistence + migrations, RabbitMQ
producers/consumers wiring the live pipeline). See `docs/` for the full plan.

### Troubleshooting

- **Ports in use (3000, 4001–4004, 5433–5436, 5672, 15672):** stop the conflicting process or edit the ports in `docker-compose.yml`.
- **`docker compose up` slow on first run:** images build from source; subsequent runs are cached.
- **401 from Event Ingestion:** include a valid `x-api-key` header (see `.env.example`).

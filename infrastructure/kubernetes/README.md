# TraceGuard on Kubernetes — self-healing demo

These manifests run the full TraceGuard stack on a local **kind**
(Kubernetes-in-Docker) cluster so you can demonstrate **self-healing**: delete a
pod and watch Kubernetes recreate it automatically.

Service and Deployment names match the Docker Compose DNS names the app already
uses (`event-ingestion`, `ingestion-db`, `rabbitmq`, …), so **no application
code changes** are needed — `EVENT_INGESTION_URL=http://event-ingestion:4001`
resolves identically via Kubernetes Service DNS.

## What self-heals, and how

| Mechanism | Manifest field | What it recovers from | How you see it |
|---|---|---|---|
| **ReplicaSet reconciliation** | `kind: Deployment` + `replicas` | A pod is deleted / its node dies | Deployment controller immediately creates a replacement pod to restore the desired replica count |
| **Liveness probe** | `livenessProbe` → `/health` | A process that is alive but hung (stops answering health) | kubelet restarts the container in place; `RESTARTS` increments, pod name unchanged |
| **Readiness probe** | `readinessProbe` → `/ready` | A pod still booting / deps not ready | Pod is kept out of the Service endpoints until `/ready` returns 200, so no traffic hits an unhealthy pod |

Every Node service exposes `/health` and `/ready`
(`packages/shared-utils/src/http.ts`); threat-intel uses its gRPC health probe
(`services/threat-intel/health_check.py`); Postgres uses `pg_isready`; RabbitMQ
uses `rabbitmq-diagnostics ping`.

## Prerequisites

- Docker running
- Images built: `docker compose build` (or you've already run `docker compose up --build`)
- `kubectl` (already installed). `kind` is installed automatically by `k8s-up.sh` if missing.

## Run it

```bash
# From the repo root
./scripts/k8s-up.sh            # install kind (if needed), create cluster,
                               # load images, apply manifests, wait for rollout

./scripts/k8s-selfheal-demo.sh # delete a pod, watch it come back automatically

./scripts/k8s-down.sh          # delete the cluster
```

| Component | URL |
|---|---|
| Dashboard | http://localhost:3000 |
| RabbitMQ management | http://localhost:15672 (traceguard / traceguard) |

## The demo, manually

```bash
kubectl get pods -n traceguard                       # all Running / 1-1 Ready
kubectl delete pod -l app=event-ingestion -n traceguard
kubectl get pods -n traceguard -w                    # new pod appears, reaches Running
kubectl get events -n traceguard --sort-by=.lastTimestamp | tail
```

Liveness-probe healing (container restarts in place, pod name stays the same):

```bash
kubectl exec -n traceguard deploy/event-ingestion -- kill 1
kubectl get pods -n traceguard -l app=event-ingestion   # RESTARTS goes up
```

## Notes

- **Storage is ephemeral** (`emptyDir`). If a database pod is recreated its data
  resets; services re-run migrations on boot (`withRetry()` in
  `packages/shared-utils/src/pg.ts`), so the stack recovers on its own.
- `imagePullPolicy: IfNotPresent` + `kind load docker-image` means the cluster
  uses your locally built images — no registry required.
- Single replica per service keeps the demo clear: deleting the one pod shows
  the ReplicaSet recreating it. Bump `replicas` to show rolling resilience.

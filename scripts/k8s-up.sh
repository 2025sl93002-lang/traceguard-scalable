#!/usr/bin/env bash
# Stand up the TraceGuard stack on a local kind (Kubernetes-in-Docker) cluster
# for the self-healing demo. Installs kind if missing, creates the cluster,
# loads the already-built images, applies the manifests, and waits for rollout.
#
# Usage: ./scripts/k8s-up.sh
# Requires: Docker running, kubectl (already present), the images built via
#           `docker compose build` (or `docker compose up --build`).
#
# Idempotent: re-running skips install/cluster-create if they already exist.
set -euo pipefail

CLUSTER="traceguard"
KIND_VERSION="v0.27.0"
REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
K8S_DIR="$REPO_ROOT/infrastructure/kubernetes"

# Only the locally-built traceguard images need loading — they exist in no
# registry. Public images (postgres, rabbitmq) are pulled from Docker Hub by the
# kubelet (imagePullPolicy: IfNotPresent); loading them via `kind load` trips a
# multi-arch digest bug in containerd's importer.
IMAGES=(
  "traceguard/web:0.1.0"
  "traceguard/event-ingestion:0.1.0"
  "traceguard/behavior-analytics:0.1.0"
  "traceguard/risk-correlation:0.1.0"
  "traceguard/alert-investigation:0.1.0"
  "traceguard/threat-intel:0.1.0"
)

DEPLOYMENTS=(
  rabbitmq ingestion-db analytics-db risk-db alerts-db
  threat-intel event-ingestion behavior-analytics
  risk-correlation alert-investigation web
)

echo "==> Checking Docker"
if ! docker info >/dev/null 2>&1; then
  echo "Docker is not running. Start Docker Desktop and retry." >&2
  exit 1
fi

# ---------------------------------------------------------------- install kind
install_kind() {
  local os arch bindir
  os="$(uname | tr '[:upper:]' '[:lower:]')"
  case "$(uname -m)" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64)  arch="amd64" ;;
    *) echo "Unsupported arch: $(uname -m)" >&2; exit 1 ;;
  esac
  bindir="$HOME/.local/bin"
  mkdir -p "$bindir"
  echo "==> Installing kind $KIND_VERSION -> $bindir/kind"
  curl -fsSLo "$bindir/kind" "https://kind.sigs.k8s.io/dl/${KIND_VERSION}/kind-${os}-${arch}"
  chmod +x "$bindir/kind"
  export PATH="$bindir:$PATH"
}

if command -v kind >/dev/null 2>&1; then
  echo "==> kind already installed: $(command -v kind)"
else
  export PATH="$HOME/.local/bin:$PATH"
  command -v kind >/dev/null 2>&1 || install_kind
fi

# ---------------------------------------------------------------- create cluster
if kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
  echo "==> kind cluster '$CLUSTER' already exists"
else
  echo "==> Creating kind cluster '$CLUSTER' (first run pulls the node image)"
  kind create cluster --config "$K8S_DIR/kind-cluster.yaml"
fi

kubectl config use-context "kind-$CLUSTER" >/dev/null

# ---------------------------------------------------------------- load images
echo "==> Loading images into the cluster (skips any not built locally)"
for img in "${IMAGES[@]}"; do
  if docker image inspect "$img" >/dev/null 2>&1; then
    echo "    loading $img"
    kind load docker-image "$img" --name "$CLUSTER" || \
      echo "    WARNING: failed to load $img (kubelet will try to pull it)" >&2
  else
    echo "    WARNING: $img not found locally — run 'docker compose build' first" >&2
  fi
done

# ---------------------------------------------------------------- apply manifests
echo "==> Applying manifests"
kubectl apply -k "$K8S_DIR"

# ---------------------------------------------------------------- wait for rollout
echo "==> Waiting for deployments to become available (up to 180s each)"
for d in "${DEPLOYMENTS[@]}"; do
  kubectl rollout status "deployment/$d" -n traceguard --timeout=180s || true
done

echo
echo "==> Pods:"
kubectl get pods -n traceguard -o wide
echo
echo "Dashboard:            http://localhost:3000"
echo "RabbitMQ management:  http://localhost:15672  (traceguard / traceguard)"
echo "Run the demo:         ./scripts/k8s-selfheal-demo.sh"
echo "Tear down:            ./scripts/k8s-down.sh"

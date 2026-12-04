#!/usr/bin/env bash
# Tear down the kind cluster used for the self-healing demo.
# Usage: ./scripts/k8s-down.sh
set -euo pipefail

CLUSTER="traceguard"
export PATH="$HOME/.local/bin:$PATH"

if kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
  echo "==> Deleting kind cluster '$CLUSTER'"
  kind delete cluster --name "$CLUSTER"
else
  echo "==> No kind cluster '$CLUSTER' found — nothing to do."
fi

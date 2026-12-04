#!/usr/bin/env bash
# Demonstrate Kubernetes self-healing: delete a running pod and watch the
# Deployment's ReplicaSet recreate it automatically — no human action, no
# scripted restart. The replacement has a new pod name and a reset age.
#
# Usage: ./scripts/k8s-selfheal-demo.sh [app-label]
#   app-label defaults to event-ingestion. Try risk-correlation, web, etc.
set -euo pipefail

APP="${1:-event-ingestion}"
NS="traceguard"

export PATH="$HOME/.local/bin:$PATH"
kubectl config use-context "kind-traceguard" >/dev/null 2>&1 || true

echo "============================================================"
echo " Kubernetes self-healing demo — target: $APP"
echo "============================================================"

echo
echo "1) Pods before (note the target pod's NAME and AGE):"
kubectl get pods -n "$NS" -l "app=$APP" -o wide

OLD_POD="$(kubectl get pods -n "$NS" -l "app=$APP" -o jsonpath='{.items[0].metadata.name}')"
if [[ -z "$OLD_POD" ]]; then
  echo "No pod found for app=$APP in namespace $NS. Is the stack up? (./scripts/k8s-up.sh)" >&2
  exit 1
fi
echo
echo "   Target pod: $OLD_POD"

echo
echo "2) Deleting the pod (simulating a crash / node failure)..."
kubectl delete pod "$OLD_POD" -n "$NS" --wait=false

echo
echo "3) Kubernetes reconciles desired state. Watching the replacement appear"
echo "   (Ctrl-C to stop watching once it is Running)..."
echo
# Poll for ~60s: show the pod list changing, stop once a NEW pod is Ready.
for i in $(seq 1 30); do
  LINE="$(kubectl get pods -n "$NS" -l "app=$APP" --no-headers 2>/dev/null || true)"
  printf '\r   [%2ds] %s' "$((i*2))" "$(echo "$LINE" | tr '\n' ' ')"
  NEW_POD="$(kubectl get pods -n "$NS" -l "app=$APP" \
    -o jsonpath='{range .items[*]}{.metadata.name}{" "}{.status.phase}{" "}{.status.containerStatuses[0].ready}{"\n"}{end}' 2>/dev/null \
    | awk -v old="$OLD_POD" '$1!=old && $2=="Running" && $3=="true" {print $1; exit}')"
  if [[ -n "${NEW_POD:-}" ]]; then
    echo
    break
  fi
  sleep 2
done

echo
echo "4) Pods after — a NEW pod is Running in place of the deleted one:"
kubectl get pods -n "$NS" -l "app=$APP" -o wide

echo
echo "5) Deployment events (proof the controller recreated it):"
kubectl get events -n "$NS" --sort-by=.lastTimestamp \
  | grep -Ei "($APP|Scaled|Killing|Started|Created)" | tail -n 12 || true

echo
echo "------------------------------------------------------------"
echo " Deleted:  $OLD_POD"
echo " Replaced by: ${NEW_POD:-<still starting — re-run 'kubectl get pods -n traceguard'>}"
echo " Self-healing = ReplicaSet reconciliation (desired replicas restored)."
echo "------------------------------------------------------------"
echo
echo "Bonus — liveness-probe healing (container restarts in place):"
echo "  kubectl exec -n $NS deploy/$APP -- kill 1"
echo "  kubectl get pods -n $NS -l app=$APP   # RESTARTS increments, name unchanged"

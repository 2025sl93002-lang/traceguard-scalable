#!/usr/bin/env bash
# Local GitHub-webhook simulator for TraceGuard demos.
#
# The corporate network's TLS proxy blocks cloudflared, so GitHub can't deliver
# real webhooks to localhost. This script plays GitHub's role instead: it signs
# payloads with the same HMAC-SHA256 secret the web app verifies and POSTs them
# to the local webhook endpoint — exercising the identical pipeline
# (signature check -> ingestion -> analytics -> risk -> alert).
#
# Usage:
#   ./scripts/simulate-github.sh activity   # push + PR + issue  -> shows as activity
#   ./scripts/simulate-github.sh alert      # baseline + off-hours spike -> raises an alert
#   ./scripts/simulate-github.sh both       # activity, then alert (default)
#
# Config (env overrides): WEB_URL, INGESTION_URL, SECRET, API_KEY, REPO, ACTOR
set -euo pipefail

WEB_URL="${WEB_URL:-http://localhost:3000}"
INGESTION_URL="${INGESTION_URL:-http://localhost:4001}"
SECRET="${GITHUB_WEBHOOK_SECRET:-tg-demo-secret-123}"
API_KEY="${INGESTION_API_KEY:-demo-key-crm}"
REPO="${REPO:-2025sl93002-lang/traceguard-scalable}"
ACTOR="${ACTOR:-2025sl93002-lang}"
MODE="${1:-both}"

HOOK="$WEB_URL/api/webhooks/github"
APP="github:$REPO"
USER="gh:$ACTOR"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

uuid() { command -v uuidgen >/dev/null && uuidgen || python3 -c 'import uuid;print(uuid.uuid4())'; }

# POST a signed webhook. $1=github event name, $2=JSON body.
send_webhook() {
  local ev="$1" body="$2" f="$TMP/body.json"
  printf '%s' "$body" > "$f"
  local sig="sha256=$(openssl dgst -sha256 -hmac "$SECRET" "$f" | sed 's/^.*= //')"
  printf '  %-14s -> ' "$ev"
  curl -s -X POST "$HOOK" \
    -H "content-type: application/json" \
    -H "x-github-event: $ev" \
    -H "x-github-delivery: $(uuid)" \
    -H "x-hub-signature-256: $sig" \
    --data-binary @"$f"
  echo
}

simulate_activity() {
  echo "== activity: signed push / PR / issue webhooks =="
  send_webhook push "{\"ref\":\"refs/heads/main\",\"repository\":{\"full_name\":\"$REPO\",\"name\":\"${REPO##*/}\"},\"sender\":{\"login\":\"$ACTOR\"},\"commits\":[{\"id\":\"a1\",\"message\":\"demo commit\"}],\"head_commit\":{\"message\":\"demo commit\",\"modified\":[\"README.md\"]}}"
  send_webhook pull_request "{\"action\":\"opened\",\"pull_request\":{\"number\":7,\"merged\":false},\"repository\":{\"full_name\":\"$REPO\",\"name\":\"${REPO##*/}\"},\"sender\":{\"login\":\"$ACTOR\"}}"
  send_webhook issues "{\"action\":\"opened\",\"issue\":{\"number\":3},\"repository\":{\"full_name\":\"$REPO\",\"name\":\"${REPO##*/}\"},\"sender\":{\"login\":\"$ACTOR\"}}"
  echo "  -> see Events/Timeline and /users/$USER in the dashboard"
}

# Alerts are temporal: the webhook always stamps "now", so a burst can't deviate
# from a baseline. We seed a realistic multi-day baseline + an off-hours spike
# straight through the ingestion API (which accepts real timestamps) so the
# analytics detectors fire FREQUENCY_SPIKE + NEW_RESOURCE_ACCESS.
simulate_alert() {
  echo "== alert: seeding baseline + off-hours spike for $USER =="
  python3 - "$INGESTION_URL" "$API_KEY" "$APP" "$USER" <<'PY'
import json, sys, urllib.request
from datetime import datetime, timedelta, timezone
url, key, app, user = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4]

def ev(ts, etype, action, resource, rtype="repo", sess="gh:baseline", meta=None):
    return {"timestamp": ts.isoformat(), "applicationId": app, "userId": user,
            "userRole": "developer", "sessionId": sess, "eventType": etype,
            "action": action, "resource": resource, "resourceType": rtype,
            "source": "webhook", "metadata": meta or {}}

def post(events):
    body = json.dumps({"events": events}).encode()
    req = urllib.request.Request(url + "/api/v1/events/bulk", body,
          {"content-type": "application/json", "x-api-key": key}, method="POST")
    with urllib.request.urlopen(req) as r:
        return json.load(r)

now = datetime.now(timezone.utc)
baseline = [ev((now - timedelta(days=d)).replace(hour=h, minute=10, second=0, microsecond=0),
               "RESOURCE_MODIFICATION", "push", "refs/heads/main", sess=f"gh:day{d}")
            for d in range(1, 6) for h in (13, 14, 15, 16)]
print("  baseline:", post(baseline))
spike = [ev(now, "RESOURCE_MODIFICATION", "push", f"src/secret_export_{i}.ts",
            sess="gh:spike", meta={"commits": 9, "recordCount": 5000}) for i in range(22)]
print("  spike:   ", post(spike))
PY
  echo "  -> a CRITICAL/HIGH alert for $USER appears at /alerts shortly"
}

case "$MODE" in
  activity) simulate_activity ;;
  alert)    simulate_alert ;;
  both)     simulate_activity; echo; simulate_alert ;;
  *) echo "usage: $0 [activity|alert|both]"; exit 1 ;;
esac

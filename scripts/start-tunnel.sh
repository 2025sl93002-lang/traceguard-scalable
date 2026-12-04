#!/usr/bin/env bash
# Starts a cloudflared quick tunnel, then registers (or updates) the GitHub webhook
# so TraceGuard receives real push/PR/issue events from the traceguard repo.
#
# Usage: ./scripts/start-tunnel.sh
# Requires: cloudflared, gh (authenticated), jq
#
# The tunnel URL changes on every run; this script handles the update automatically.
set -euo pipefail

REPO="2025sl93002-lang/traceguard-scalable"
WEBHOOK_SECRET="${GITHUB_WEBHOOK_SECRET:-tg-demo-secret-123}"
LOCAL_URL="http://localhost:3000"
LOG="/tmp/cf-traceguard.log"
EVENTS="push,pull_request,issues,create,delete,release"

echo "Starting cloudflared tunnel → $LOCAL_URL"
# Kill any existing cloudflared for this tunnel
pkill -f "cloudflared tunnel --url $LOCAL_URL" 2>/dev/null || true

# http2 protocol avoids UDP/QUIC firewall blocks
cloudflared tunnel --url "$LOCAL_URL" --protocol http2 --logfile "$LOG" &
CF_PID=$!
echo "cloudflared PID: $CF_PID"

# Wait up to 30s for the tunnel URL
echo "Waiting for tunnel URL..."
TUNNEL_URL=""
for i in $(seq 1 30); do
  TUNNEL_URL=$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOG" 2>/dev/null | head -1 || true)
  [ -n "$TUNNEL_URL" ] && break
  sleep 1
done

if [ -z "$TUNNEL_URL" ]; then
  echo "ERROR: Tunnel failed to start. Check $LOG"
  kill $CF_PID 2>/dev/null
  exit 1
fi

ENDPOINT="$TUNNEL_URL/api/webhooks/github"
echo "Tunnel URL: $TUNNEL_URL"
echo "Webhook endpoint: $ENDPOINT"

# Find existing webhook for this repo that points to /api/webhooks/github
HOOK_ID=$(gh api "repos/$REPO/hooks" --jq '.[] | select(.config.url | contains("api/webhooks/github")) | .id' 2>/dev/null | head -1 || true)

if [ -n "$HOOK_ID" ]; then
  echo "Updating existing webhook #$HOOK_ID"
  gh api "repos/$REPO/hooks/$HOOK_ID" \
    --method PATCH \
    --field "active=true" \
    --field "config[url]=$ENDPOINT" \
    --field "config[content_type]=json" \
    --field "config[secret]=$WEBHOOK_SECRET" \
    --jq '"Webhook updated → " + .config.url'
else
  echo "Creating new webhook"
  HOOK_ID=$(gh api "repos/$REPO/hooks" \
    --method POST \
    --field "name=web" \
    --field "active=true" \
    --field "events[]=$(echo $EVENTS | tr ',' '\n' | sed 's/^/--field events[]=/;s/$//')" \
    --field "config[url]=$ENDPOINT" \
    --field "config[content_type]=json" \
    --field "config[secret]=$WEBHOOK_SECRET" \
    --field "config[insecure_ssl]=0" \
    --jq '.id')
  echo "Webhook created #$HOOK_ID → $ENDPOINT"
fi

# Send a ping to verify the pipeline
echo "Sending ping test..."
gh api "repos/$REPO/hooks/$HOOK_ID/pings" --method POST && echo "Ping sent OK"

echo ""
echo "✓ Tunnel active. Push commits to github.com/$REPO and they will appear"
echo "  in the Activity Timeline as user: gh:$(echo $REPO | cut -d/ -f1)"
echo ""
echo "Press Ctrl-C to stop the tunnel."
wait $CF_PID

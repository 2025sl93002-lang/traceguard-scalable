# GitHub Integration — Setup & Testing Guide

TraceGuard ingests **real GitHub activity** via GitHub webhooks. The webhook
endpoint lives in the Next.js gateway (not a new microservice): it verifies the
HMAC-SHA256 signature, normalizes the payload into the canonical TraceGuard
event schema, and forwards it to the Event Ingestion service — from there it
flows through RabbitMQ and the four services like any other source.

```
GitHub repo → webhook → /api/webhooks/github (verify + normalize) → Event Ingestion → RabbitMQ → Analytics → Risk → Alerts → Dashboard
```

## 1. Configure the secret

Pick a strong random secret and set it where TraceGuard runs (never commit it):

```bash
# in your .env
GITHUB_OWNER=2025sl93002-lang
GITHUB_REPO=<your-repo-name>
GITHUB_WEBHOOK_SECRET=<generate-a-long-random-string>
```

Restart the `web` container so it picks up the env. The Integrations page will
then show **Secret configured**. The secret is read server-side only and is
never returned to the browser.

## 2. Expose the endpoint publicly

GitHub must reach your machine. Use any tunnel, e.g.:

```bash
cloudflared tunnel --url http://localhost:3010      # or: ngrok http 3010
```

This gives you a public URL like `https://<something>.trycloudflare.com`.
Your webhook URL is that public URL + `/api/webhooks/github`.

## 3. Add the webhook on GitHub

On a repository you own under **https://github.com/2025sl93002-lang**:

1. **Settings → Webhooks → Add webhook**.
2. **Payload URL:** `https://<public-url>/api/webhooks/github`
3. **Content type:** `application/json`
4. **Secret:** the same value as `GITHUB_WEBHOOK_SECRET`.
5. **Events:** choose *Let me select individual events* → Pushes, Pull requests,
   Issues, Branch or tag creation/deletion, Releases. (Or "Send me everything".)
6. Save. GitHub sends a `ping` — TraceGuard verifies the signature and
   acknowledges it (no event emitted for `ping`).

## 4. Generate activity & verify

- Push a commit, open/merge a PR, or open an issue.
- Integrations page → **GitHub** shows *Total received*, *Last event*, and
  *Last signature: valid*.
- **Event Explorer** → filter by application `github:<owner>/<repo>` to see the
  normalized events.
- **Activity Timeline** → enter `gh:<your-github-login>` to see them chronologically.

## 5. Local test without GitHub (optional)

You can exercise the endpoint with a correctly-signed request:

```bash
SECRET='<your-secret>'
BODY='{"ref":"refs/heads/main","commits":[{"id":"abc"}],"repository":{"full_name":"2025sl93002-lang/demo"},"sender":{"login":"2025sl93002-lang"}}'
SIG="sha256=$(printf '%s' "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | awk '{print $2}')"
curl -s -X POST http://localhost:3010/api/webhooks/github \
  -H "x-github-event: push" -H "x-github-delivery: test-1" \
  -H "x-hub-signature-256: $SIG" -H "content-type: application/json" \
  --data "$BODY"
```

A wrong/absent signature returns **401** and is recorded as a rejected delivery.

## Security notes

- Signatures are verified with a constant-time comparison **before** the payload
  is parsed or trusted.
- The secret is never logged and never sent to the frontend.
- Deliveries are idempotent: the `X-GitHub-Delivery` id seeds the event id, so
  GitHub retries are de-duplicated by the ingestion service.
- The endpoint is rate-limited (`WEBHOOK_RATE_LIMIT_PER_MIN`, default 120/min).

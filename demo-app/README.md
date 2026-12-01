# Acme Portal — standalone monitored app

**Acme Portal is a separate application**, not part of TraceGuard. It's a small
but real business app (login, roles & permissions, records you can create/edit/
export, file downloads, an admin area). Every security-relevant action it emits
a structured event to TraceGuard's **Event Ingestion REST API** — exactly how a
real customer app would integrate. TraceGuard then ingests, detects anomalies,
correlates risk, raises alerts, and (optionally) runs AI analysis.

```
Acme Portal (:4500)  ──REST events──▶  TraceGuard Ingestion (:4001)  ──▶  RabbitMQ ──▶ Analytics ──▶ Risk ──▶ Alerts ──▶ Dashboard (:3010)
```

## Run it

TraceGuard must be running first (e.g. `docker compose up` in the repo root).

```bash
cd demo-app
cp .env.example .env     # adjust INGESTION_URL / key if needed
node server.mjs          # → http://localhost:4500
```

Zero dependencies (Node ≥ 18 built-ins only). The ingestion API key is held
**server-side** and never sent to the browser.

## Demo users (synthetic — no real data)

| User | Password | Role | Can access |
|---|---|---|---|
| alice | acme | developer | source code |
| bob | acme | analyst | customer records, financial reports |
| charlie | acme | admin | everything |
| mallory | acme | developer | source code (acts as a *compromised* account in demos) |

## What generates events

- **Login / logout** (wrong password a few times → repeated-failure signal).
- **Open / modify / create** a record (permission-gated).
- **Export records** (bulk → volume signal).
- **Download a file**.
- **Admin area** (admin only; others → unauthorized).
- **Force access** to a locked resource (repeated denied → unauthorized → alert).

Watch the results at **http://localhost:3010/alerts** and
**http://localhost:3010/timeline** (user id `acme:<username>`).

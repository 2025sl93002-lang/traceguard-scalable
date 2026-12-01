import 'server-only';
import { serviceFetch } from './gateway';

/**
 * Server-orchestrated demo scenarios for the Demo Workspace. Each emits a
 * sequence of canonical events through the real Event Ingestion API so the
 * backend pipeline (analytics → risk → alerts) reacts — nothing is faked in the
 * UI. Clearly labelled demo-only.
 */
const API_KEY = process.env.INGESTION_API_KEY ?? 'demo-key-crm';
const APP_ID = 'demo-workspace';

export const SCENARIOS = [
  { id: 'normal', name: 'A · Normal Activity', description: 'Alice (developer) does routine work. Expect events, but no high-severity alert.' },
  { id: 'unusual', name: 'B · Unusual but Legitimate', description: 'Bob (analyst) does a larger-than-usual export. Expect a low/medium anomaly with explanation.' },
  { id: 'suspicious', name: 'C · Suspicious Activity', description: 'Compromised account: off-hours login → permission change → forced access to sensitive records. Expect a correlated HIGH/CRITICAL alert.' },
] as const;

export type ScenarioId = (typeof SCENARIOS)[number]['id'];

interface EventInput {
  timestamp: string;
  applicationId: string;
  userId: string;
  userRole: string;
  sessionId: string;
  eventType: string;
  action: string;
  resource: string;
  resourceType: string;
  source?: string;
  metadata?: Record<string, unknown>;
}

const past = (daysAgo: number, hourUtc: number, minute: number): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hourUtc, minute, 0, 0);
  return d.toISOString();
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function ev(userId: string, role: string, session: string, type: string, action: string, resource: string, resourceType: string, metadata: Record<string, unknown> = {}, timestamp?: string): EventInput {
  return {
    timestamp: timestamp ?? new Date().toISOString(),
    applicationId: APP_ID,
    userId,
    userRole: role,
    sessionId: session,
    eventType: type,
    action,
    resource,
    resourceType,
    source: 'simulator',
    metadata: { ...metadata, scenario: metadata.scenario ?? 'demo' },
  };
}

async function ingest(events: EventInput[]): Promise<number> {
  const res = await serviceFetch<{ accepted: number }>('ingestion', '/api/v1/events/bulk', {
    method: 'POST',
    headers: { 'x-api-key': API_KEY },
    body: JSON.stringify({ events }),
  });
  return res.accepted;
}

function baseline(userId: string, role: string, resource: string, resourceType: string): EventInput[] {
  return Array.from({ length: 22 }, (_, i) => ev(userId, role, `base-${userId}-${i}`, i % 5 === 0 ? 'LOGIN' : 'RESOURCE_ACCESS', 'read', resource, resourceType, { authorized: true, recordCount: 1, scenario: 'baseline' }, past(2, 10, i % 60)));
}

export async function runScenario(id: ScenarioId): Promise<{ scenario: ScenarioId; userId: string; ingested: number; note: string }> {
  if (id === 'normal') {
    const u = 'demo-alice';
    const s = `wf-normal-${Date.now()}`;
    const ingested = await ingest([
      ...baseline(u, 'developer', 'source_code', 'repo'),
      ev(u, 'developer', s, 'LOGIN', 'login', 'auth', 'session'),
      ev(u, 'developer', s, 'RESOURCE_ACCESS', 'read', 'source_code', 'repo', { authorized: true }),
      ev(u, 'developer', s, 'RESOURCE_MODIFICATION', 'update', 'source_code', 'repo', { authorized: true }),
    ]);
    return { scenario: id, userId: u, ingested, note: 'Routine activity; no high-severity alert expected.' };
  }

  if (id === 'unusual') {
    const u = 'demo-bob';
    const s = `wf-unusual-${Date.now()}`;
    let ingested = await ingest(baseline(u, 'analyst', 'customer_records', 'data'));
    await sleep(1500);
    ingested += await ingest([
      ev(u, 'analyst', s, 'RESOURCE_ACCESS', 'read', 'financial_reports', 'finance', { authorized: true }, past(1, 14, 5)),
      ev(u, 'analyst', s, 'DATA_EXPORT', 'export_records', 'financial_reports', 'finance', { authorized: true, recordCount: 2200 }, past(1, 14, 10)),
    ]);
    return { scenario: id, userId: u, ingested, note: 'A larger-than-usual export; expect a low/medium anomaly.' };
  }

  // suspicious — compromised account, fresh session so a new alert is raised each run.
  const u = 'demo-compromised';
  const s = `wf-suspicious-${Date.now()}`;
  const seq: EventInput[] = [
    ev(u, 'developer', s, 'LOGIN', 'login', 'auth', 'session', { newDevice: true }, past(1, 3, 0)),
    ev(u, 'developer', s, 'PERMISSION_CHANGE', 'grant', 'elevated_access', 'permission', {}, past(1, 3, 2)),
    ev(u, 'developer', s, 'RESOURCE_ACCESS', 'denied', 'customer_records', 'data', { authorized: false, requiredPermission: 'data' }, past(1, 3, 4)),
    ev(u, 'developer', s, 'RESOURCE_ACCESS', 'forced', 'financial_reports', 'finance', { authorized: false, requiredPermission: 'finance' }, past(1, 3, 6)),
    ev(u, 'developer', s, 'DATA_EXPORT', 'export_records', 'customer_records', 'data', { authorized: false, requiredPermission: 'data', recordCount: 5000 }, past(1, 3, 8)),
  ];
  // Emit individually so each flows through the pipeline as a discrete event.
  let ingested = 0;
  for (const e of seq) {
    ingested += await ingest([e]);
    await sleep(150);
  }
  return { scenario: id, userId: u, ingested, note: 'Correlated compromise sequence with forced/unauthorized access; expect a HIGH/CRITICAL alert.' };
}

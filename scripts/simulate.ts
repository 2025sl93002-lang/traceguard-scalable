/**
 * TraceGuard pipeline simulator.
 *
 * Posts synthetic behavioral events to the Event Ingestion API so the full
 * pipeline (ingestion → analytics → risk → alerts) can be exercised end-to-end.
 * Phase 3 expands this into a 30-user generator with role profiles; for now it
 * supports the key assignment scenarios.
 *
 *   pnpm simulate                 # normal baseline activity
 *   pnpm simulate compromise      # account-compromise sequence (-> HIGH alert)
 *   pnpm simulate cross-app       # cross-application suspicious sequence
 */
const INGESTION_URL = process.env.INGESTION_URL ?? 'http://localhost:4001';
const ANALYTICS_URL = process.env.ANALYTICS_URL ?? 'http://localhost:4002';
const API_KEY = process.env.SIM_API_KEY ?? 'demo-key-crm';

type EventInput = {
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
};

async function post(event: EventInput): Promise<void> {
  const res = await fetch(`${INGESTION_URL}/api/v1/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
    body: JSON.stringify(event),
  });
  if (!res.ok) {
    console.error(`  ✗ ${event.eventType} -> ${res.status} ${await res.text()}`);
  } else {
    const body = (await res.json()) as { status: string };
    console.log(`  ✓ ${event.eventType.padEnd(18)} ${event.resource.padEnd(20)} (${body.status})`);
  }
}

async function postBulk(events: EventInput[]): Promise<number> {
  const res = await fetch(`${INGESTION_URL}/api/v1/events/bulk`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': API_KEY },
    body: JSON.stringify({ events }),
  });
  if (!res.ok) {
    console.error(`  ✗ bulk -> ${res.status} ${await res.text()}`);
    return 0;
  }
  const body = (await res.json()) as { accepted: number };
  return body.accepted;
}

const iso = (daysAgo: number, hourUtc: number, minute = Math.floor(Math.random() * 60)): string => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hourUtc, minute, 0, 0);
  return d.toISOString();
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Wait until the analytics service has folded at least `min` events into the
 * user's baseline, so subsequent deviations are evaluated against a mature
 * profile rather than racing the async consumer.
 */
async function waitForBaseline(userId: string, min: number): Promise<void> {
  process.stdout.write(`  …waiting for baseline (${userId} ≥ ${min} events) `);
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${ANALYTICS_URL}/api/v1/profiles/${userId}`);
      if (res.ok) {
        const p = (await res.json()) as { totalEvents: number };
        if (p.totalEvents >= min) {
          console.log(`✓ (${p.totalEvents})`);
          return;
        }
      }
    } catch {
      /* analytics not ready yet */
    }
    process.stdout.write('.');
    await sleep(500);
  }
  console.log(' (timeout — proceeding anyway)');
}

async function normal(): Promise<void> {
  console.log('Scenario: NORMAL activity (expect no high-severity alert)');
  const users = [
    { id: 'user-101', role: 'sales', app: 'crm-demo' },
    { id: 'user-102', role: 'hr', app: 'hr-demo' },
    { id: 'user-103', role: 'engineer', app: 'coderepo-demo' },
  ];
  for (const u of users) {
    const session = `sess-${u.id}-${Date.now()}`;
    // Establish a baseline during business hours (10:00 UTC, two days ago).
    for (let i = 0; i < 25; i++) {
      await post({
        timestamp: iso(2, 10, i % 60),
        applicationId: u.app,
        userId: u.id,
        userRole: u.role,
        sessionId: session,
        eventType: i % 5 === 0 ? 'LOGIN' : 'DATA_ACCESS',
        action: 'read',
        resource: `record-${i % 4}`,
        resourceType: 'record',
        metadata: { recordCount: 1 },
      });
    }
  }
}

async function compromise(): Promise<void> {
  console.log('Scenario: ACCOUNT COMPROMISE (expect correlated HIGH-risk alert)');
  const user = 'user-104';
  const role = 'sales';
  const session = `sess-compromise-${Date.now()}`;

  // First, build a normal baseline so deviations are meaningful.
  for (let i = 0; i < 22; i++) {
    await post({
      timestamp: iso(2, 10, i % 60),
      applicationId: 'crm-demo',
      userId: user,
      userRole: role,
      sessionId: `sess-baseline-${i}`,
      eventType: 'DATA_ACCESS',
      action: 'read',
      resource: 'customer_records',
      resourceType: 'customer',
      metadata: { recordCount: 1 },
    });
  }

  console.log('  -- suspicious sequence --');
  await waitForBaseline(user, 20);
  await post({ timestamp: iso(1, 3, 0), applicationId: 'crm-demo', userId: user, userRole: role, sessionId: session, eventType: 'LOGIN', action: 'login', resource: 'auth', resourceType: 'session', metadata: { newDevice: true } });
  await post({ timestamp: iso(1, 3, 5), applicationId: 'crm-demo', userId: user, userRole: role, sessionId: session, eventType: 'PERMISSION_CHANGE', action: 'grant', resource: 'admin_role', resourceType: 'permission', metadata: {} });
  await post({ timestamp: iso(1, 3, 10), applicationId: 'crm-demo', userId: user, userRole: role, sessionId: session, eventType: 'RESOURCE_ACCESS', action: 'read', resource: 'salary_export_config', resourceType: 'config', metadata: {} });
  await post({ timestamp: iso(1, 3, 15), applicationId: 'crm-demo', userId: user, userRole: role, sessionId: session, eventType: 'DATA_EXPORT', action: 'export', resource: 'customer_records', resourceType: 'customer', metadata: { recordCount: 4200 } });
}

async function crossApp(): Promise<void> {
  console.log('Scenario: CROSS-APPLICATION suspicious sequence');
  const user = 'user-105';
  const role = 'analyst';
  const session = `sess-crossapp-${Date.now()}`;
  for (let i = 0; i < 22; i++) {
    await post({ timestamp: iso(2, 10, i % 60), applicationId: 'crm-demo', userId: user, userRole: role, sessionId: `base-${i}`, eventType: 'DATA_ACCESS', action: 'read', resource: 'reports', resourceType: 'report', metadata: { recordCount: 1 } });
  }
  console.log('  -- cross-app sequence --');
  await waitForBaseline(user, 20);
  await post({ timestamp: iso(1, 2, 0), applicationId: 'hr-demo', userId: user, userRole: role, sessionId: session, eventType: 'RESOURCE_ACCESS', action: 'read', resource: 'employee_salaries', resourceType: 'hr_record', metadata: {} });
  await post({ timestamp: iso(1, 2, 5), applicationId: 'coderepo-demo', userId: user, userRole: role, sessionId: session, eventType: 'FILE_DOWNLOAD', action: 'download', resource: 'private_repo.zip', resourceType: 'repo', metadata: { recordCount: 1200 } });
  await post({ timestamp: iso(1, 2, 10), applicationId: 'docmgmt-demo', userId: user, userRole: role, sessionId: session, eventType: 'DATA_EXPORT', action: 'export', resource: 'confidential_docs', resourceType: 'document', metadata: { recordCount: 900 } });
}

async function seed(): Promise<void> {
  console.log('Scenario: SEED — generating ~30 synthetic users across roles');
  const roles = [
    { role: 'sales', app: 'crm-demo', resources: ['customer_records', 'deals', 'leads'] },
    { role: 'hr', app: 'hr-demo', resources: ['employee_profiles', 'payroll', 'benefits'] },
    { role: 'engineer', app: 'coderepo-demo', resources: ['service-a', 'service-b', 'infra'] },
    { role: 'analyst', app: 'crm-demo', resources: ['reports', 'dashboards'] },
    { role: 'support', app: 'docmgmt-demo', resources: ['tickets', 'kb_articles'] },
  ];

  let total = 0;
  for (let n = 1; n <= 30; n++) {
    const r = roles[n % roles.length];
    const userId = `user-2${String(n).padStart(2, '0')}`;
    const count = 18 + Math.floor(Math.random() * 20); // 18–37 events
    const events: EventInput[] = Array.from({ length: count }, (_, i) => ({
      timestamp: iso(2 + (i % 3), 9 + (i % 8), i % 60), // business hours, last few days
      applicationId: r.app,
      userId,
      userRole: r.role,
      sessionId: `seed-${userId}-${Math.floor(i / 6)}`,
      eventType: i % 6 === 0 ? 'LOGIN' : 'DATA_ACCESS',
      action: 'read',
      resource: r.resources[i % r.resources.length],
      resourceType: 'record',
      metadata: { recordCount: 1 + (i % 3) },
    }));
    total += await postBulk(events);
  }
  console.log(`  ✓ seeded ${total} baseline events across 30 users`);

  // Inject one simulated insider: a burst of activity far above peers.
  console.log('  -- injecting insider burst (user-229) --');
  const insider = 'user-229';
  const burst: EventInput[] = Array.from({ length: 45 }, (_, i) => ({
    timestamp: iso(1, 21, i % 60), // 45 events packed into one late hour
    applicationId: 'crm-demo',
    userId: insider,
    userRole: 'analyst',
    sessionId: `insider-${insider}`,
    eventType: 'DATA_ACCESS',
    action: 'read',
    resource: `sensitive_dataset_${i % 15}`,
    resourceType: 'dataset',
    metadata: { recordCount: 50 },
  }));
  total += await postBulk(burst);

  console.log(`  ✓ total ingested: ${total}. Run "pnpm simulate compromise" for the compromise alert.`);
}

async function main(): Promise<void> {
  const scenario = process.argv[2] ?? 'normal';
  console.log(`→ Ingestion endpoint: ${INGESTION_URL}\n`);
  if (scenario === 'compromise') await compromise();
  else if (scenario === 'cross-app') await crossApp();
  else if (scenario === 'seed') await seed();
  else await normal();
  console.log('\nDone. Watch alerts at http://localhost:3000/alerts and RabbitMQ at http://localhost:15672');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

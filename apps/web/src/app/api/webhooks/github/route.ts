import { NextResponse } from 'next/server';
import { serviceFetch } from '@/lib/gateway';
import { verifySignature, normalizeGithubEvent, webhookStatus } from '@/lib/github';

export const dynamic = 'force-dynamic';

const INGESTION_API_KEY = process.env.INGESTION_API_KEY ?? 'demo-key-crm';

// Simple in-memory rate limit for this public endpoint.
const hits: number[] = [];
const LIMIT = Number(process.env.WEBHOOK_RATE_LIMIT_PER_MIN ?? 120);
function rateLimited(): boolean {
  const now = Date.now();
  while (hits.length && now - hits[0]! > 60_000) hits.shift();
  if (hits.length >= LIMIT) return true;
  hits.push(now);
  return false;
}

export async function POST(req: Request) {
  if (rateLimited()) return NextResponse.json({ error: 'Rate limit exceeded' }, { status: 429 });

  const raw = await req.text();
  const signature = req.headers.get('x-hub-signature-256');
  const ghEvent = req.headers.get('x-github-event') ?? 'unknown';
  const deliveryId = req.headers.get('x-github-delivery');

  // Verify signature BEFORE parsing/trusting the payload.
  const valid = verifySignature(raw, signature);
  webhookStatus.lastSignatureValid = valid;
  if (!valid) {
    webhookStatus.lastError = 'Invalid or missing signature';
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(raw);
  } catch {
    webhookStatus.lastError = 'Invalid JSON payload';
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const events = normalizeGithubEvent(ghEvent, payload, deliveryId);
  webhookStatus.totalReceived += 1;
  webhookStatus.lastEventType = ghEvent;
  webhookStatus.lastEventAt = new Date().toISOString();
  webhookStatus.lastDeliveryId = deliveryId;
  webhookStatus.lastError = null;

  if (events.length === 0) {
    return NextResponse.json({ ok: true, accepted: 0, note: `event "${ghEvent}" acknowledged (no tracked activity)` });
  }

  try {
    const res = await serviceFetch<{ accepted: number; duplicates?: number }>('ingestion', '/api/v1/events/bulk', {
      method: 'POST',
      headers: { 'x-api-key': INGESTION_API_KEY },
      body: JSON.stringify({ events }),
    });
    return NextResponse.json({ ok: true, event: ghEvent, ...res });
  } catch (err) {
    // Never silently drop — surface the failure (without leaking the secret).
    webhookStatus.lastError = `Ingestion unavailable: ${(err as Error).message}`;
    return NextResponse.json({ error: 'Downstream ingestion failed' }, { status: 502 });
  }
}

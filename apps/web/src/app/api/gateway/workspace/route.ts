import { NextResponse } from 'next/server';
import { recordAction, DEMO_USERS, RESOURCES, type ActionRequest } from '@/lib/workspace';

export const dynamic = 'force-dynamic';

// Expose the demo users + resources so the client renders the correct, server-authoritative model.
export async function GET() {
  return NextResponse.json({ users: DEMO_USERS, resources: RESOURCES });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Partial<ActionRequest>;
  if (!body.userId || !body.sessionId || !body.action) {
    return NextResponse.json({ ok: false, message: 'userId, sessionId and action are required' }, { status: 400 });
  }
  try {
    const result = await recordAction(body as ActionRequest);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, message: `Ingestion unavailable: ${(err as Error).message}` }, { status: 502 });
  }
}

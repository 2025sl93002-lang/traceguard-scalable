import { NextResponse } from 'next/server';
import { getServicesHealth, breakerSnapshots } from '@/lib/gateway';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [services, breakers] = await Promise.all([getServicesHealth(), Promise.resolve(breakerSnapshots())]);
  const up = services.filter((s) => s.status === 'ok').length;
  return NextResponse.json({
    services,
    breakers,
    summary: { up, total: services.length },
    checkedAt: new Date().toISOString(),
  });
}

import { NextResponse } from 'next/server';
import { getServicesHealth, breakerSnapshots, remoteBreakerSnapshots } from '@/lib/gateway';

export const dynamic = 'force-dynamic';

export async function GET() {
  const [services, remoteBreakers] = await Promise.all([getServicesHealth(), remoteBreakerSnapshots()]);
  const breakers = [...breakerSnapshots(), ...remoteBreakers];
  const up = services.filter((s) => s.status === 'ok').length;
  return NextResponse.json({
    services,
    breakers,
    summary: { up, total: services.length },
    checkedAt: new Date().toISOString(),
  });
}

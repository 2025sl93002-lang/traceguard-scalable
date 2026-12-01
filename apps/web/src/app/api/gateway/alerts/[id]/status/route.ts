import { NextResponse } from 'next/server';
import { serviceFetch } from '@/lib/gateway';

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const body = await req.json().catch(() => ({}));
  try {
    const result = await serviceFetch('alerts', `/api/v1/alerts/${id}/status`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    });
    return NextResponse.json(result);
  } catch (err) {
    const msg = (err as Error).message;
    const status = msg.includes('409') ? 409 : msg.includes('404') ? 404 : 502;
    return NextResponse.json({ error: msg }, { status });
  }
}

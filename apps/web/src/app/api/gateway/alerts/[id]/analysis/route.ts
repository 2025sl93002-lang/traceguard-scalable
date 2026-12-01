import { NextResponse } from 'next/server';
import { getAlert } from '@/lib/api';
import { analyzeAlert } from '@/lib/ai';

export const dynamic = 'force-dynamic';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const alert = await getAlert(id);
  if (!alert) return NextResponse.json({ error: 'Alert not found' }, { status: 404 });
  try {
    const result = await analyzeAlert(alert);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: `Analysis failed: ${(err as Error).message}` }, { status: 502 });
  }
}

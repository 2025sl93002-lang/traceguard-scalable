import { NextResponse } from 'next/server';
import { SCENARIOS, runScenario, type ScenarioId } from '@/lib/scenarios';

export const dynamic = 'force-dynamic';

export async function GET() {
  return NextResponse.json({ scenarios: SCENARIOS });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { scenario?: string };
  const id = body.scenario as ScenarioId | undefined;
  if (!id || !SCENARIOS.some((s) => s.id === id)) {
    return NextResponse.json({ error: 'Unknown scenario', available: SCENARIOS.map((s) => s.id) }, { status: 400 });
  }
  try {
    const result = await runScenario(id);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: 'Scenario failed', detail: (err as Error).message }, { status: 502 });
  }
}

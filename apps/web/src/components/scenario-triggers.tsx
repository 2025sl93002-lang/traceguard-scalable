'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Play, Loader2, CheckCircle2 } from 'lucide-react';

const SCENARIOS = [
  { id: 'normal', name: 'A · Normal Activity', desc: 'Alice does routine work — expect no high-severity alert.' },
  { id: 'unusual', name: 'B · Unusual but Legitimate', desc: 'Bob does a larger-than-usual export — expect a low/medium anomaly.' },
  { id: 'suspicious', name: 'C · Suspicious Activity', desc: 'Compromised account: off-hours → permission change → forced access — expect HIGH/CRITICAL.' },
];

interface Result {
  scenario: string;
  userId: string;
  ingested: number;
  note: string;
}

export function ScenarioTriggers() {
  const [running, setRunning] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(id: string) {
    setRunning(id);
    setResult(null);
    setError(null);
    try {
      const res = await fetch('/api/gateway/scenarios', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ scenario: id }),
      });
      const body = await res.json();
      if (!res.ok) setError(body.error ?? 'Scenario failed');
      else setResult(body);
    } catch {
      setError('Could not reach the gateway');
    } finally {
      setRunning(null);
    }
  }

  return (
    <div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {SCENARIOS.map((s) => (
          <div key={s.id} className="flex items-start justify-between gap-3 rounded-lg border border-slate-800 bg-slate-900/40 p-4">
            <div>
              <div className="text-sm font-medium text-slate-200">{s.name}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">{s.desc}</div>
            </div>
            <button
              onClick={() => run(s.id)}
              disabled={running !== null}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
            >
              {running === s.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
              Run
            </button>
          </div>
        ))}
      </div>

      {error && <p className="mt-3 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-300">{error}</p>}
      {result && (
        <div className="mt-3 flex items-center justify-between rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-300">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4" />
            Ingested {result.ingested} events as <span className="font-mono">{result.userId}</span>. {result.note}
          </span>
          <Link href="/alerts" className="rounded-md bg-emerald-500/20 px-2.5 py-1 font-medium hover:bg-emerald-500/30">
            View alerts →
          </Link>
        </div>
      )}
    </div>
  );
}

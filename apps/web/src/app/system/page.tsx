'use client';

import { useEffect, useState } from 'react';
import { Activity, RefreshCw, CircleCheck, CircleX, CircleAlert } from 'lucide-react';
import { Card, CardHeader, PageHeader, Badge } from '@/components/ui';
import { Topology, TopologyLegend } from '@/components/topology';
import { cn } from '@/lib/ui';

interface HealthResponse {
  services: { name: string; url: string; status: 'ok' | 'degraded' | 'down'; detail?: unknown }[];
  breakers: { name: string; state: string; consecutiveFailures: number; openedCount: number; lastError?: string }[];
  summary: { up: number; total: number };
  checkedAt: string;
}

const STATUS_META: Record<string, { icon: React.ReactNode; badge: string }> = {
  ok: { icon: <CircleCheck className="h-4 w-4 text-emerald-400" />, badge: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30' },
  degraded: { icon: <CircleAlert className="h-4 w-4 text-amber-400" />, badge: 'bg-amber-500/15 text-amber-300 ring-amber-500/30' },
  down: { icon: <CircleX className="h-4 w-4 text-rose-400" />, badge: 'bg-rose-500/15 text-rose-300 ring-rose-500/30' },
};

const BREAKER_BADGE: Record<string, string> = {
  CLOSED: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
  HALF_OPEN: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  OPEN: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
};

const BREAKER_DESC: Record<string, string> = {
  'gateway->alert-service': 'BFF → alert-investigation (REST). Fails fast to a degraded UI.',
  'risk->threat-intel': 'risk-correlation → threat-intel (gRPC). Falls back to an empty verdict.',
};

const FLOW = [
  'Event Ingestion',
  'RabbitMQ · event.ingested',
  'Behavior Analytics',
  'RabbitMQ · anomaly.detected',
  'Risk Correlation',
  'RabbitMQ · risk.evaluated',
  'Alert & Investigation',
];

export default function SystemPage() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);

  async function load() {
    setLoading(true);
    try {
      const res = await fetch('/api/gateway/health', { cache: 'no-store' });
      setData(await res.json());
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  return (
    <div>
      <PageHeader
        title="System & Health"
        description="Live status of the backend services, the message pipeline, and the circuit breakers guarding synchronous dependencies."
        action={
          <button
            onClick={load}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
          </button>
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {(data?.services ?? []).map((s) => {
          const meta = STATUS_META[s.status];
          return (
            <Card key={s.name}>
              <div className="flex items-center justify-between px-5 py-4">
                <div className="flex items-center gap-3">
                  {meta.icon}
                  <div>
                    <div className="text-sm font-semibold capitalize text-white">{s.name}</div>
                    <div className="text-[11px] text-slate-500">{s.url}</div>
                  </div>
                </div>
                <Badge className={meta.badge}>{s.status.toUpperCase()}</Badge>
              </div>
            </Card>
          );
        })}
        {!data && !loading && (
          <Card>
            <div className="px-5 py-6 text-sm text-slate-400">Gateway unreachable.</div>
          </Card>
        )}
      </div>

      <Card className="mt-6">
        <CardHeader title="Circuit Breakers" subtitle="Synchronous dependencies guarded against cascading failure" />
        <div className="divide-y divide-slate-800/60">
          {(data?.breakers ?? []).map((b) => (
            <div key={b.name} className="flex items-center justify-between px-5 py-4">
              <div>
                <div className="font-mono text-xs text-slate-300">{b.name}</div>
                {BREAKER_DESC[b.name] && (
                  <div className="mt-0.5 text-[11px] text-slate-400">{BREAKER_DESC[b.name]}</div>
                )}
                <div className="mt-1 text-[11px] text-slate-500">
                  consecutive failures: {b.consecutiveFailures} · times opened: {b.openedCount}
                  {b.lastError ? ` · last error: ${b.lastError}` : ''}
                </div>
              </div>
              <Badge className={BREAKER_BADGE[b.state] ?? ''}>{b.state}</Badge>
            </div>
          ))}
          {!data?.breakers?.length && <div className="px-5 py-4 text-sm text-slate-500">No breaker data.</div>}
        </div>
      </Card>

      <Card className="mt-6">
        <CardHeader title="Live Network Topology" subtitle="Real service graph — traffic animates along each edge; a node and its links turn red when it goes down" />
        <div className="px-3 py-4">
          <Topology health={data} />
        </div>
        <TopologyLegend />
      </Card>

      <Card className="mt-6">
        <CardHeader title="Event Flow" subtitle="Asynchronous pipeline topology (RabbitMQ topic exchange)" />
        <div className="flex flex-wrap items-center gap-2 px-5 py-6">
          {FLOW.map((node, i) => (
            <div key={node} className="flex items-center gap-2">
              <span
                className={cn(
                  'rounded-lg px-3 py-1.5 text-xs font-medium',
                  node.startsWith('RabbitMQ')
                    ? 'bg-violet-500/10 text-violet-300 ring-1 ring-violet-500/20'
                    : 'bg-slate-800/80 text-slate-200 ring-1 ring-slate-700',
                )}
              >
                {node}
              </span>
              {i < FLOW.length - 1 && <Activity className="h-3.5 w-3.5 text-slate-600" />}
            </div>
          ))}
        </div>
        <div className="border-t border-slate-800/60 px-5 py-3 text-[11px] text-slate-500">
          Broker and per-database health checks are reported by each service&apos;s <code className="text-slate-400">/health</code> endpoint. Live broker/DB wiring lands in Phase 2.
        </div>
      </Card>
    </div>
  );
}

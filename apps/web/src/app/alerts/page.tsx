import Link from 'next/link';
import { ShieldAlert, Search } from 'lucide-react';
import { listAlerts } from '@/lib/api';
import { Card, PageHeader, EmptyState, SeverityBadge, StatusBadge, Badge } from '@/components/ui';
import { timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

const SEVERITIES = ['', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO'];
const STATUSES = ['', 'NEW', 'INVESTIGATING', 'CONFIRMED', 'FALSE_POSITIVE', 'RESOLVED'];

export default async function AlertsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { items, total, degraded } = await listAlerts({
    q: sp.q,
    severity: sp.severity,
    status: sp.status,
    limit: 100,
  });

  return (
    <div>
      <PageHeader
        title="Alerts"
        description="Security alerts raised by the risk-correlation pipeline."
        action={<Badge className="bg-slate-500/15 text-slate-300 ring-slate-500/30">{total} total</Badge>}
      />

      {degraded && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
          Alert service is unavailable — showing a fallback response via the gateway circuit breaker.
        </div>
      )}

      <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
        <div className="flex-1 min-w-48">
          <label className="mb-1 block text-[11px] text-slate-500">Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-500" />
            <input
              name="q"
              defaultValue={sp.q ?? ''}
              placeholder="user, title, application…"
              className="w-full rounded-lg border border-slate-800 bg-slate-900/60 py-2 pl-8 pr-3 text-sm text-slate-200 placeholder:text-slate-600 focus:border-[#ef233c]/60 focus:outline-none"
            />
          </div>
        </div>
        <Select name="severity" label="Severity" options={SEVERITIES} value={sp.severity} />
        <Select name="status" label="Status" options={STATUSES} value={sp.status} />
        <button className="rounded-lg bg-[#ef233c] px-4 py-2 text-sm font-medium text-white hover:bg-[#d11f33]">Filter</button>
        <Link href="/alerts" className="rounded-lg border border-slate-800 px-4 py-2 text-sm text-slate-400 hover:bg-slate-800/40">
          Reset
        </Link>
      </form>

      <Card>
        {items.length === 0 ? (
          <EmptyState
            icon={<ShieldAlert className="h-8 w-8" />}
            title="No alerts match"
            description="Run a demo scenario from Integrations to generate alerts, or clear the filters."
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800/60 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3 font-medium">Severity</th>
                <th className="px-5 py-3 font-medium">Title</th>
                <th className="px-5 py-3 font-medium">User</th>
                <th className="px-5 py-3 font-medium">Apps</th>
                <th className="px-5 py-3 font-medium">Risk</th>
                <th className="px-5 py-3 font-medium">Status</th>
                <th className="px-5 py-3 font-medium">Raised</th>
              </tr>
            </thead>
            <tbody>
              {items.map((a) => (
                <tr key={a.id} className="group border-b border-slate-800/40 last:border-0 hover:bg-slate-800/30">
                  <td className="px-5 py-3">
                    <SeverityBadge severity={a.severity} />
                  </td>
                  <td className="px-5 py-3">
                    <Link href={`/alerts/${a.id}`} className="font-medium text-slate-200 group-hover:text-red-400">
                      {a.title}
                    </Link>
                  </td>
                  <td className="px-5 py-3 font-mono text-xs text-slate-400">{a.userId}</td>
                  <td className="px-5 py-3 text-xs text-slate-400">{a.applicationIds.join(', ') || '—'}</td>
                  <td className="px-5 py-3 font-semibold text-slate-200">{a.riskScore}</td>
                  <td className="px-5 py-3">
                    <StatusBadge status={a.status} />
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-500">{timeAgo(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function Select({ name, label, options, value }: { name: string; label: string; options: string[]; value?: string }) {
  return (
    <div>
      <label className="mb-1 block text-[11px] text-slate-500">{label}</label>
      <select
        name={name}
        defaultValue={value ?? ''}
        className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm text-slate-200 focus:border-[#ef233c]/60 focus:outline-none"
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o === '' ? 'All' : o.replace('_', ' ')}
          </option>
        ))}
      </select>
    </div>
  );
}

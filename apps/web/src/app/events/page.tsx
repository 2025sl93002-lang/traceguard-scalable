import Link from 'next/link';
import { ScrollText } from 'lucide-react';
import { listEvents } from '@/lib/api';
import { Card, PageHeader, EmptyState, Badge } from '@/components/ui';
import { timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

const APPS = ['', 'live-demo-app', 'crm-demo', 'hr-demo', 'coderepo-demo', 'docmgmt-demo'];

export default async function EventsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { items, total, degraded } = await listEvents({
    applicationId: sp.applicationId,
    userId: sp.userId,
    limit: 100,
  });

  return (
    <div>
      <PageHeader
        title="Event Explorer"
        description="Normalized behavioral events as ingested across all applications."
        action={<Badge className="bg-slate-500/15 text-slate-300 ring-slate-500/30">{total} events</Badge>}
      />

      {degraded && (
        <div className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-300">
          Event Ingestion service is unavailable.
        </div>
      )}

      <form className="mb-4 flex flex-wrap items-end gap-3" method="get">
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">Application</label>
          <select name="applicationId" defaultValue={sp.applicationId ?? ''} className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm text-slate-200 focus:border-[#ef233c]/60 focus:outline-none">
            {APPS.map((a) => (
              <option key={a} value={a}>{a === '' ? 'All applications' : a}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">User ID</label>
          <input name="userId" defaultValue={sp.userId ?? ''} placeholder="user-104" className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:border-[#ef233c]/60 focus:outline-none" />
        </div>
        <button className="rounded-lg bg-[#ef233c] px-4 py-2 text-sm font-medium text-white hover:bg-[#d11f33]">Filter</button>
        <Link href="/events" className="rounded-lg border border-slate-800 px-4 py-2 text-sm text-slate-400 hover:bg-slate-800/40">Reset</Link>
      </form>

      <Card>
        {items.length === 0 ? (
          <EmptyState icon={<ScrollText className="h-8 w-8" />} title="No events" description="Ingest events via the simulator, the REST API, or a demo scenario." />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800/60 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3 font-medium">Time</th>
                <th className="px-5 py-3 font-medium">Type</th>
                <th className="px-5 py-3 font-medium">User</th>
                <th className="px-5 py-3 font-medium">Application</th>
                <th className="px-5 py-3 font-medium">Resource</th>
                <th className="px-5 py-3 font-medium">Session</th>
              </tr>
            </thead>
            <tbody>
              {items.map((e) => (
                <tr key={e.eventId} className="border-b border-slate-800/40 last:border-0 hover:bg-slate-800/30">
                  <td className="px-5 py-2.5 text-xs text-slate-500">{timeAgo(e.timestamp)}</td>
                  <td className="px-5 py-2.5">
                    <span className="font-mono text-[11px] text-slate-300">{e.eventType}</span>
                  </td>
                  <td className="px-5 py-2.5 font-mono text-xs text-slate-400">{e.userId}</td>
                  <td className="px-5 py-2.5 text-xs text-slate-400">{e.applicationId}</td>
                  <td className="px-5 py-2.5 text-xs text-slate-400">{e.resource}</td>
                  <td className="px-5 py-2.5 font-mono text-[11px] text-slate-600">{e.sessionId}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

import Link from 'next/link';
import { Clock, Github, AppWindow, Boxes } from 'lucide-react';
import { listEvents } from '@/lib/api';
import { Card, PageHeader, EmptyState, Badge } from '@/components/ui';
import { timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

function sourceMeta(source: string, applicationId: string) {
  if (source === 'github' || applicationId.startsWith('github:')) return { label: 'GitHub', icon: <Github className="h-3.5 w-3.5" />, cls: 'bg-violet-500/15 text-violet-300 ring-violet-500/30', dot: 'bg-violet-400' };
  if (applicationId === 'demo-workspace') return { label: 'Workspace', icon: <AppWindow className="h-3.5 w-3.5" />, cls: 'bg-sky-500/15 text-sky-300 ring-sky-500/30', dot: 'bg-sky-400' };
  return { label: applicationId, icon: <Boxes className="h-3.5 w-3.5" />, cls: 'bg-slate-500/15 text-slate-300 ring-slate-500/30', dot: 'bg-slate-500' };
}

export default async function TimelinePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const userId = sp.userId ?? '';
  const { items } = userId ? await listEvents({ userId, limit: 200 }) : { items: [] };
  const sorted = [...items].sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return (
    <div>
      <PageHeader title="Activity Timeline" description="Chronological activity for a user across GitHub and the Demo Workspace." />

      <form className="mb-4 flex items-end gap-3" method="get">
        <div>
          <label className="mb-1 block text-[11px] text-slate-500">User ID</label>
          <input name="userId" defaultValue={userId} placeholder="demo-alice  or  gh:2025sl93002-lang" className="w-80 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:border-[#ef233c]/60 focus:outline-none" />
        </div>
        <button className="rounded-lg bg-[#ef233c] px-4 py-2 text-sm font-medium text-white hover:bg-[#d11f33]">Show timeline</button>
      </form>

      <Card>
        {!userId ? (
          <EmptyState icon={<Clock className="h-8 w-8" />} title="Pick a user" description="Enter a user id (e.g. demo-alice, or gh:<login> for GitHub) to see their activity across sources." />
        ) : sorted.length === 0 ? (
          <EmptyState icon={<Clock className="h-8 w-8" />} title="No activity" description={`No events found for "${userId}".`} />
        ) : (
          <ol className="relative ml-6 border-l border-slate-800 px-6 py-5">
            {sorted.map((e) => {
              const m = sourceMeta(e.source, e.applicationId);
              const denied = (e.metadata as { authorized?: unknown })?.authorized === false || e.action === 'denied' || e.action === 'forced';
              return (
                <li key={e.eventId} className="mb-4 last:mb-0">
                  <span className={`absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full ${m.dot}`} />
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge className={m.cls}>{m.icon}<span className="ml-1">{m.label}</span></Badge>
                    <span className="font-mono text-xs text-slate-300">{e.eventType}</span>
                    <span className="text-xs text-slate-500">· {e.action} · {e.resource}</span>
                    {denied && <Badge className="bg-rose-500/15 text-rose-300 ring-rose-500/30">denied</Badge>}
                    <span className="ml-auto text-[11px] text-slate-600">{timeAgo(e.timestamp)}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </Card>

      <p className="mt-4 text-[11px] text-slate-600">Tip: run a scenario or use the <Link href="/workspace" className="text-[#ef233c]">Demo Workspace</Link>, then view <code className="text-slate-400">demo-alice</code> / <code className="text-slate-400">demo-compromised</code> here.</p>
    </div>
  );
}

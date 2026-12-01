import Link from 'next/link';
import { Users } from 'lucide-react';
import { listProfiles, recentRiskAssessments } from '@/lib/api';
import { Card, PageHeader, EmptyState, Badge } from '@/components/ui';
import { SEVERITY_STYLES, timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const [profiles, assessments] = await Promise.all([listProfiles(), recentRiskAssessments(300)]);

  const risk = new Map<string, { score: number; severity: string }>();
  for (const a of assessments) {
    const cur = risk.get(a.userId);
    if (!cur || a.score > cur.score) risk.set(a.userId, { score: a.score, severity: a.severity });
  }

  const rows = profiles
    .map((p) => ({ p, risk: risk.get(p.userId) }))
    .sort((a, b) => (b.risk?.score ?? 0) - (a.risk?.score ?? 0));

  return (
    <div>
      <PageHeader
        title="Users & Behavior"
        description="Behavioral profiles, typical activity, and peer-group context across monitored applications."
        action={<Badge className="bg-slate-500/15 text-slate-300 ring-slate-500/30">{profiles.length} users</Badge>}
      />

      <Card>
        {rows.length === 0 ? (
          <EmptyState
            icon={<Users className="h-8 w-8" />}
            title="No behavioral profiles yet"
            description="Profiles are built by the Behavior Analytics service as events flow in. Seed data with `pnpm simulate seed` or run a scenario."
          />
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-800/60 text-left text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-5 py-3 font-medium">User</th>
                <th className="px-5 py-3 font-medium">Role</th>
                <th className="px-5 py-3 font-medium">Events</th>
                <th className="px-5 py-3 font-medium">Active hours (UTC)</th>
                <th className="px-5 py-3 font-medium">Peak risk</th>
                <th className="px-5 py-3 font-medium">Last seen</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ p, risk: r }) => (
                <tr key={p.userId} className="group border-b border-slate-800/40 last:border-0 hover:bg-slate-800/30">
                  <td className="px-5 py-3">
                    <Link href={`/users/${encodeURIComponent(p.userId)}`} className="font-mono text-xs text-slate-200 group-hover:text-sky-300">
                      {p.userId}
                    </Link>
                    {p.coldStart && <span className="ml-2 text-[10px] text-slate-600">cold-start</span>}
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-400">{p.userRole}</td>
                  <td className="px-5 py-3 text-slate-300">{p.totalEvents}</td>
                  <td className="px-5 py-3 text-xs text-slate-500">{p.activeHours.length ? p.activeHours.join(', ') : '—'}</td>
                  <td className="px-5 py-3">
                    {r ? (
                      <span className={`inline-flex items-center gap-1.5`}>
                        <span className="font-semibold text-slate-200">{r.score}</span>
                        <Badge className={SEVERITY_STYLES[r.severity]?.className ?? ''}>{r.severity}</Badge>
                      </span>
                    ) : (
                      <span className="text-xs text-slate-600">—</span>
                    )}
                  </td>
                  <td className="px-5 py-3 text-xs text-slate-500">{timeAgo(p.lastSeen)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

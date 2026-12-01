import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Clock, Boxes, Activity } from 'lucide-react';
import { behaviorSummary, riskForUser } from '@/lib/api';
import { Card, CardHeader, Badge, SeverityBadge, EmptyState } from '@/components/ui';
import { timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

export default async function UserDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const userId = decodeURIComponent(id);
  const [summary, risk] = await Promise.all([behaviorSummary(userId), riskForUser(userId)]);
  if (!summary) notFound();

  const p = summary.profile;

  return (
    <div>
      <Link href="/users" className="mb-4 inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to users
      </Link>

      <div className="mb-6 flex items-center gap-3">
        <h1 className="font-mono text-xl font-semibold text-white">{userId}</h1>
        <Badge className="bg-slate-500/15 text-slate-300 ring-slate-500/30">{p.userRole}</Badge>
        {p.coldStart && <Badge className="bg-amber-500/15 text-amber-300 ring-amber-500/30">cold-start</Badge>}
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Total events" value={p.totalEvents} />
        <Stat label="Hourly rate (mean)" value={p.hourlyRate.mean} hint={`σ ${p.hourlyRate.stdDev}`} />
        <Stat label="Known resources" value={p.knownResources.length} />
        <Stat label="Applications" value={p.knownApplications.length} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Typical Activity" subtitle="Learned behavioral baseline" action={<Activity className="h-4 w-4 text-slate-500" />} />
          <div className="space-y-3 px-5 py-4 text-xs">
            <Row label="Active hours (UTC)" value={p.activeHours.length ? p.activeHours.join(', ') : '—'} />
            <Row label="First seen" value={timeAgo(p.firstSeen)} />
            <Row label="Last seen" value={timeAgo(p.lastSeen)} />
            <div>
              <div className="mb-1 text-slate-500">Known resources</div>
              <div className="flex flex-wrap gap-1.5">
                {p.knownResources.slice(0, 20).map((r) => (
                  <span key={r} className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-300">{r}</span>
                ))}
                {p.knownResources.length === 0 && <span className="text-slate-600">none yet</span>}
              </div>
            </div>
          </div>
        </Card>

        <Card>
          <CardHeader title="Recent Anomalies" action={<Boxes className="h-4 w-4 text-slate-500" />} />
          {summary.recentAnomalies.length === 0 ? (
            <EmptyState title="No anomalies" description="This user's recent activity matches their baseline and peer group." />
          ) : (
            <div className="divide-y divide-slate-800/60">
              {summary.recentAnomalies.map((s) => (
                <div key={s.id} className="flex items-start justify-between gap-4 px-5 py-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-medium text-slate-300">{s.type.replace('_', ' ')}</span>
                      <SeverityBadge severity={s.severity} />
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">{s.explanation}</div>
                  </div>
                  <span className="shrink-0 text-[11px] text-slate-600">{timeAgo(s.detectedAt)}</span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader title="Risk History" action={<Clock className="h-4 w-4 text-slate-500" />} />
        {risk.length === 0 ? (
          <EmptyState title="No risk assessments" description="No correlated risk has been evaluated for this user yet." />
        ) : (
          <div className="flex flex-wrap gap-2 px-5 py-4">
            {risk.slice(0, 20).map((a) => (
              <div key={a.id} className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-xs">
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-slate-200">{a.score}</span>
                  <SeverityBadge severity={a.severity} />
                </div>
                <div className="mt-1 text-[10px] text-slate-500">{timeAgo(a.evaluatedAt)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string | number; hint?: string }) {
  return (
    <div className="rounded-xl border border-slate-800/60 bg-slate-900/40 p-4">
      <div className="text-xs text-slate-400">{label}</div>
      <div className="mt-2 text-2xl font-semibold text-white">{value}</div>
      {hint && <div className="mt-0.5 text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-300">{value}</span>
    </div>
  );
}

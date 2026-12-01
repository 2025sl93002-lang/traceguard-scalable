import Link from 'next/link';
import { Activity, AlertTriangle, Boxes, Database, ShieldAlert, Users, Zap, Gauge } from 'lucide-react';
import { getOverviewMetrics } from '@/lib/metrics';
import { listAlerts, topRiskUsers } from '@/lib/api';
import { StatCard } from '@/components/stat-card';
import { Card, CardHeader, PageHeader, Badge, EmptyState, SeverityBadge } from '@/components/ui';
import { AlertsBySeverityChart } from '@/components/charts';
import { SEVERITY_STYLES, timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  const [m, recent, topUsers] = await Promise.all([
    getOverviewMetrics(),
    listAlerts({ limit: 6 }),
    topRiskUsers(6),
  ]);

  return (
    <div>
      <PageHeader
        title="Security Overview"
        description="Behavioral signals, risk, and alerts across all monitored applications."
        action={
          <Badge className={m.degraded ? 'bg-amber-500/15 text-amber-300 ring-amber-500/30' : 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30'}>
            {m.servicesUp}/{m.servicesTotal} services up{m.degraded ? ' · degraded' : ''}
          </Badge>
        }
      />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard label="Monitored Applications" value={m.monitoredApplications} icon={<Boxes className="h-4 w-4" />} accent="sky" />
        <StatCard label="Active Users" value={m.activeUsers} icon={<Users className="h-4 w-4" />} accent="violet" />
        <StatCard label="Events Processed" value={m.eventsProcessed.toLocaleString()} icon={<Zap className="h-4 w-4" />} accent="emerald" />
        <StatCard label="Anomalies Detected" value={m.anomaliesDetected} icon={<Activity className="h-4 w-4" />} accent="amber" />
        <StatCard label="Active Alerts" value={m.activeAlerts} icon={<ShieldAlert className="h-4 w-4" />} accent="amber" />
        <StatCard label="Critical Alerts" value={m.criticalAlerts} icon={<AlertTriangle className="h-4 w-4" />} accent="rose" />
        <StatCard label="Average Risk Level" value={m.averageRisk} hint="0–100 scale" icon={<Gauge className="h-4 w-4" />} accent="violet" />
        <StatCard label="Pipeline Health" value={`${m.servicesUp}/${m.servicesTotal}`} hint="services responding" icon={<Database className="h-4 w-4" />} accent="emerald" />
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Risk Activity" subtitle="Risk score trend over time" />
          <EmptyState
            title="Awaiting pipeline data"
            description="Risk activity over time renders once events flow through ingestion → analytics → risk. Run a demo scenario from Integrations to populate the pipeline."
          />
        </Card>
        <Card>
          <CardHeader title="Alerts by Severity" />
          <AlertsBySeverityChart data={m.alertsBySeverity} />
        </Card>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent Alerts" subtitle="Most recently raised" action={<Link href="/alerts" className="text-xs text-[#ef233c] hover:text-red-400">View all →</Link>} />
          {recent.items.length === 0 ? (
            <EmptyState title="No recent alerts" description="Alerts raised by the risk-correlation pipeline will appear here." />
          ) : (
            <div className="divide-y divide-slate-800/60">
              {recent.items.map((a) => (
                <Link key={a.id} href={`/alerts/${a.id}`} className="flex items-center justify-between gap-3 px-5 py-3 hover:bg-slate-800/30">
                  <div className="min-w-0">
                    <div className="truncate text-sm text-slate-200">{a.title}</div>
                    <div className="text-[11px] text-slate-500">{a.userId} · {timeAgo(a.createdAt)}</div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="text-sm font-semibold text-slate-300">{a.riskScore}</span>
                    <SeverityBadge severity={a.severity} />
                  </div>
                </Link>
              ))}
            </div>
          )}
        </Card>
        <Card>
          <CardHeader title="Top-Risk Users" subtitle="Highest current behavioral risk" action={<Link href="/users" className="text-xs text-[#ef233c] hover:text-red-400">View all →</Link>} />
          {topUsers.length === 0 ? (
            <EmptyState title="No ranked users yet" description="User risk rankings appear after behavioral baselines are established." />
          ) : (
            <div className="divide-y divide-slate-800/60">
              {topUsers.map((u) => (
                <Link key={u.userId} href={`/users/${encodeURIComponent(u.userId)}`} className="flex items-center justify-between px-5 py-3 hover:bg-slate-800/30">
                  <span className="font-mono text-xs text-slate-300">{u.userId}</span>
                  <span className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-200">{u.score}</span>
                    <Badge className={SEVERITY_STYLES[u.severity]?.className ?? ''}>{u.severity}</Badge>
                  </span>
                </Link>
              ))}
            </div>
          )}
        </Card>
      </div>

      <p className="mt-6 text-center text-[11px] text-slate-600">
        TraceGuard analyzes observable behavior to flag activity for investigation. It does not infer intent, personality, or guilt.
      </p>
    </div>
  );
}

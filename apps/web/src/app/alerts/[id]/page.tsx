import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ListChecks, FileSearch, Boxes, Clock } from 'lucide-react';
import type { RiskFactor } from '@traceguard/shared-types';
import { getAlert, riskForUser } from '@/lib/api';
import { Card, CardHeader, SeverityBadge, StatusBadge, Badge } from '@/components/ui';
import { AlertActions, FeedbackForm } from '@/components/alert-actions';
import { AiAnalysis } from '@/components/ai-analysis';
import { timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

/** Deterministic, evidence-based recommendations (no LLM required). */
const RECOMMENDATIONS: Record<string, string> = {
  PERMISSION_CHANGE: 'Verify the permission/role change was authorized through the normal approval process.',
  VOLUME_ANOMALY: 'Review the exported/downloaded dataset and confirm a legitimate business justification.',
  OFF_HOURS_ACTIVITY: 'Confirm with the user (or their manager) whether the off-hours activity was expected.',
  NEW_RESOURCE_ACCESS: 'Check whether access to the newly-touched resource fits the user’s role.',
  NEW_APPLICATION: 'Confirm the user legitimately began using this application.',
  FREQUENCY_SPIKE: 'Inspect the activity burst for automation, scripted access, or credential sharing.',
  PEER_DEVIATION: 'Compare the user’s activity with same-role peers to judge whether it is justified.',
  UNUSUAL_SEQUENCE: 'Walk the action sequence step by step and validate each step was intended.',
  CORRELATED_SEQUENCE: 'Treat the correlated sequence as a potential incident; consider session containment.',
};

export default async function InvestigationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const alert = await getAlert(id);
  if (!alert) notFound();

  const factors = (alert.evidence?.factors as RiskFactor[] | undefined) ?? [];
  const sequence = (alert.evidence?.sequence as string[] | undefined) ?? [];
  const userRisk = await riskForUser(alert.userId);
  const recs = [...new Set(factors.map((f) => RECOMMENDATIONS[f.signalType]).filter(Boolean))];

  return (
    <div>
      <Link href="/alerts" className="mb-4 inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-slate-200">
        <ArrowLeft className="h-3.5 w-3.5" /> Back to alerts
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-3">
            <h1 className="text-xl font-semibold tracking-tight text-white">{alert.title}</h1>
            <SeverityBadge severity={alert.severity} />
            <StatusBadge status={alert.status} />
          </div>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">{alert.reason}</p>
          <div className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
            <span className="font-mono">{alert.userId}</span>
            <span>· role {alert.userRole}</span>
            <span>· raised {timeAgo(alert.createdAt)}</span>
            <span>· apps {alert.applicationIds.join(', ') || '—'}</span>
          </div>
        </div>
        <div className="text-right">
          <div className="text-3xl font-semibold text-white">{alert.riskScore}</div>
          <div className="text-[11px] text-slate-500">risk score / 100</div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardHeader title="AI Analysis" subtitle="Evidence-based assessment — not a determination of guilt or intent" />
            <AiAnalysis alertId={alert.id} />
          </Card>

          <Card>
            <CardHeader title="Risk Factors" subtitle="Every point traces to a weighted, explainable signal" />
            <div className="divide-y divide-slate-800/60">
              {factors.length === 0 && <p className="px-5 py-4 text-sm text-slate-500">No factor breakdown recorded.</p>}
              {factors.map((f, i) => (
                <div key={i} className="flex items-start justify-between gap-4 px-5 py-3">
                  <div>
                    <div className="text-xs font-medium text-slate-300">{f.signalType.replace('_', ' ')}</div>
                    <div className="mt-0.5 text-xs text-slate-500">{f.description}</div>
                  </div>
                  <Badge className="bg-violet-500/15 text-violet-300 ring-violet-500/30">+{f.contribution}</Badge>
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHeader title="Evidence Timeline" subtitle="Signals and lifecycle events for this alert" />
            <ol className="relative ml-5 border-l border-slate-800 px-5 py-4">
              {alert.timeline.map((t, i) => (
                <li key={i} className="mb-4 last:mb-0">
                  <span className="absolute -left-[5px] mt-1 h-2.5 w-2.5 rounded-full bg-slate-600" />
                  <div className="flex items-center gap-2">
                    <Badge className="bg-slate-500/15 text-slate-300 ring-slate-500/30">{t.kind}</Badge>
                    <span className="text-[11px] text-slate-500">{timeAgo(t.at)}</span>
                  </div>
                  <p className="mt-1 text-sm text-slate-300">{t.summary}</p>
                </li>
              ))}
            </ol>
          </Card>

          {sequence.length > 0 && (
            <Card>
              <CardHeader title="Observed Action Sequence" />
              <div className="flex flex-wrap items-center gap-2 px-5 py-4 text-xs">
                {sequence.map((s, i) => (
                  <span key={i} className="rounded-md bg-slate-800/80 px-2 py-1 font-mono text-slate-300">
                    {s}
                  </span>
                ))}
              </div>
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader title="Status" action={<FileSearch className="h-4 w-4 text-slate-500" />} />
            <div className="px-5 py-4">
              <AlertActions alertId={alert.id} status={alert.status} />
            </div>
          </Card>

          <Card>
            <CardHeader title="Recommended Steps" action={<ListChecks className="h-4 w-4 text-slate-500" />} />
            <ul className="space-y-2 px-5 py-4 text-xs text-slate-300">
              {recs.length === 0 && <li className="text-slate-500">Review the evidence and confirm intent with the user.</li>}
              {recs.map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#ef233c]" />
                  {r}
                </li>
              ))}
            </ul>
          </Card>

          <Card>
            <CardHeader title="User Risk History" action={<Clock className="h-4 w-4 text-slate-500" />} />
            <div className="px-5 py-4 text-xs text-slate-400">
              {userRisk.length === 0 ? (
                <span className="text-slate-500">No prior assessments.</span>
              ) : (
                <ul className="space-y-1.5">
                  {userRisk.slice(0, 6).map((a) => (
                    <li key={a.id} className="flex items-center justify-between">
                      <span>{timeAgo(a.evaluatedAt)}</span>
                      <span className="font-semibold text-slate-300">
                        {a.score} · {a.severity}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </Card>

          <Card>
            <CardHeader title="Analyst Feedback" action={<Boxes className="h-4 w-4 text-slate-500" />} />
            <div className="px-5 py-4">
              <FeedbackForm alertId={alert.id} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

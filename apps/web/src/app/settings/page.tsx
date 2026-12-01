import { Settings as SettingsIcon } from 'lucide-react';
import { Card, CardHeader, PageHeader } from '@/components/ui';

const GROUPS = [
  {
    title: 'Detection Configuration',
    items: [
      ['Cold-start threshold', '20 events', 'ANALYTICS_COLD_START_THRESHOLD'],
      ['Risk alert threshold', '60 / 100', 'RISK_ALERT_THRESHOLD'],
    ],
  },
  {
    title: 'Circuit Breaker',
    items: [
      ['Failure threshold', '5 consecutive', 'CB_FAILURE_THRESHOLD'],
      ['Call timeout', '3000 ms', 'CB_TIMEOUT_MS'],
      ['Open duration', '15000 ms', 'CB_OPEN_MS'],
      ['Half-open recovery attempts', '2', 'CB_HALF_OPEN_ATTEMPTS'],
    ],
  },
  {
    title: 'Ingestion',
    items: [['Rate limit', '600 / min', 'INGESTION_RATE_LIMIT_PER_MIN']],
  },
];

export default function SettingsPage() {
  return (
    <div>
      <PageHeader title="Settings" description="Detection, risk, circuit breaker, and integration configuration. All values are environment-driven." />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {GROUPS.map((g) => (
          <Card key={g.title}>
            <CardHeader title={g.title} action={<SettingsIcon className="h-4 w-4 text-slate-500" />} />
            <div className="divide-y divide-slate-800/60">
              {g.items.map(([label, value, envVar]) => (
                <div key={label} className="flex items-center justify-between px-5 py-3 text-xs">
                  <div>
                    <div className="text-slate-300">{label}</div>
                    <code className="text-[11px] text-slate-600">{envVar}</code>
                  </div>
                  <span className="rounded bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-slate-300">{value}</span>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
      <p className="mt-6 text-[11px] text-slate-500">
        Defaults shown; override via environment variables (see <code className="text-slate-400">.env.example</code>). Editable UI controls connect in a later phase.
      </p>
    </div>
  );
}

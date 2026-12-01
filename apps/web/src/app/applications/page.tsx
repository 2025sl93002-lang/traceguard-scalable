import Link from 'next/link';
import { Boxes, KeyRound, Terminal, Play, Github, AppWindow, CheckCircle2, XCircle } from 'lucide-react';
import { Card, CardHeader, PageHeader, Badge } from '@/components/ui';
import { ScenarioTriggers } from '@/components/scenario-triggers';
import { listEvents } from '@/lib/api';
import { githubConfig, webhookStatus } from '@/lib/github';
import { timeAgo } from '@/lib/ui';

export const dynamic = 'force-dynamic';

const DEMO_SOURCES = [
  { id: 'crm-demo', name: 'CRM', type: 'CRM', apiKey: 'demo-key-crm' },
  { id: 'hr-demo', name: 'HR System', type: 'HR', apiKey: 'demo-key-hr' },
  { id: 'coderepo-demo', name: 'Code Repository', type: 'CODE_REPOSITORY', apiKey: 'demo-key-coderepo' },
  { id: 'docmgmt-demo', name: 'Document Management', type: 'DOCUMENT_MANAGEMENT', apiKey: 'demo-key-docmgmt' },
];

export default async function ApplicationsPage() {
  const workspaceEvents = (await listEvents({ applicationId: 'demo-workspace', limit: 1 })).total;

  return (
    <div>
      <PageHeader title="Integrations" description="Connect real activity sources to TraceGuard. Each source sends events to the Event Ingestion API; the pipeline does the rest." />

      {/* GitHub integration */}
      <Card className="mb-4">
        <CardHeader
          title="GitHub"
          subtitle="Real repository activity via GitHub webhooks (HMAC-SHA256 verified)"
          action={
            <Badge className={githubConfig.secretConfigured ? 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30' : 'bg-amber-500/15 text-amber-300 ring-amber-500/30'}>
              {githubConfig.secretConfigured ? 'Secret configured' : 'Secret not set'}
            </Badge>
          }
        />
        <div className="grid grid-cols-1 gap-4 px-5 py-4 lg:grid-cols-2">
          <div className="space-y-2 text-xs">
            <Row label="Owner" value={githubConfig.owner} mono />
            <Row label="Repository" value={githubConfig.repo || '(set GITHUB_REPO)'} mono />
            <Row label="Webhook endpoint" value="<public-url>/api/webhooks/github" mono />
            <Row label="Content type" value="application/json" />
            <Row label="Events" value="push, pull_request, issues, create, delete, release" />
          </div>
          <div className="space-y-2 rounded-lg border border-slate-800 bg-slate-950/50 p-4 text-xs">
            <div className="mb-1 font-medium text-slate-300">Delivery status</div>
            <Row label="Total received" value={String(webhookStatus.totalReceived)} />
            <Row label="Last event" value={webhookStatus.lastEventType ? `${webhookStatus.lastEventType} · ${timeAgo(webhookStatus.lastEventAt!)}` : '—'} />
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Last signature</span>
              {webhookStatus.lastSignatureValid === null ? (
                <span className="text-slate-600">no deliveries yet</span>
              ) : webhookStatus.lastSignatureValid ? (
                <span className="inline-flex items-center gap-1 text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" /> valid</span>
              ) : (
                <span className="inline-flex items-center gap-1 text-rose-400"><XCircle className="h-3.5 w-3.5" /> rejected</span>
              )}
            </div>
            {webhookStatus.lastError && <div className="text-rose-400">error: {webhookStatus.lastError}</div>}
          </div>
        </div>
        <div className="border-t border-slate-800/60 px-5 py-3 text-[11px] text-slate-500">
          <Github className="mr-1 inline h-3.5 w-3.5" /> Setup guide:{' '}
          <code className="text-slate-400">docs/github-integration.md</code>. Expose the endpoint with a tunnel (e.g. <code className="text-slate-400">cloudflared</code>/<code className="text-slate-400">ngrok</code>), then add it as a webhook on a repo under <code className="text-slate-400">{githubConfig.owner}</code> with the shared secret.
        </div>
      </Card>

      {/* Demo Workspace */}
      <Card className="mb-4">
        <CardHeader title="Demo Workspace" subtitle="An in-app monitored business application" action={<Badge className="bg-[#ef233c]/15 text-red-300 ring-[#ef233c]/30">Built-in</Badge>} />
        <div className="flex flex-wrap items-center justify-between gap-4 px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-gradient-to-br from-[#ef233c]/20 to-transparent text-red-300"><AppWindow className="h-5 w-5" /></span>
            <div>
              <div className="text-sm font-semibold text-white">demo-workspace</div>
              <div className="text-[11px] text-slate-500">Synthetic users perform permission-gated actions that emit real events.</div>
              <div className="mt-1 text-xs text-slate-400">Events received: <span className="font-semibold text-slate-200">{workspaceEvents}</span></div>
            </div>
          </div>
          <Link href="/workspace" className="inline-flex items-center gap-1.5 rounded-lg border border-[#ef233c]/40 bg-[#ef233c]/10 px-3 py-2 text-xs font-medium text-red-200 hover:bg-[#ef233c]/20">
            <Play className="h-3.5 w-3.5" /> Open workspace →
          </Link>
        </div>
      </Card>

      <Card className="mb-4">
        <CardHeader title="Demo Scenario Generator" subtitle="Server-orchestrated sequences through the real pipeline" action={<Play className="h-4 w-4 text-slate-500" />} />
        <div className="px-5 py-4"><ScenarioTriggers /></div>
      </Card>

      <Card className="mb-4">
        <CardHeader title="Integrate any app via REST" subtitle="The same contract GitHub and the Demo Workspace use" />
        <div className="px-5 py-4">
          <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950/80 p-4 text-[12px] leading-relaxed text-slate-300"><code>{`curl -X POST http://localhost:4001/api/v1/events \\
  -H "content-type: application/json" -H "x-api-key: demo-key-crm" \\
  -d '{"timestamp":"${new Date().toISOString()}","applicationId":"my-app",
       "userId":"user-1","userRole":"analyst","sessionId":"s-1",
       "eventType":"DATA_EXPORT","action":"export","resource":"records",
       "resourceType":"data","source":"application","metadata":{"recordCount":50}}'`}</code></pre>
          <p className="mt-3 flex items-center gap-2 text-[11px] text-slate-500"><Terminal className="h-3.5 w-3.5" /> Demo keys below are illustrative sources used by the scenario generator.</p>
        </div>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {DEMO_SOURCES.map((app) => (
          <Card key={app.id}>
            <div className="px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-medium text-white"><Boxes className="h-4 w-4 text-slate-500" /> {app.name}</div>
              <div className="mt-2 space-y-1 text-[11px] text-slate-500">
                <div className="font-mono text-slate-400">{app.id}</div>
                <div className="flex items-center gap-1"><KeyRound className="h-3 w-3" /> <code className="text-slate-400">{app.apiKey}</code></div>
                <Badge className="bg-slate-500/15 text-slate-300 ring-slate-500/30">Simulated</Badge>
              </div>
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-slate-500">{label}</span>
      <span className={mono ? 'truncate font-mono text-slate-300' : 'text-slate-300'}>{value}</span>
    </div>
  );
}

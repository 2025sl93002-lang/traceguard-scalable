'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { UserCog, ShieldCheck, Download, Upload, FilePlus2, Pencil, Lock, RotateCcw, LogIn } from 'lucide-react';
import { TraceGuardClient } from '@/lib/event-sdk';
import { Card, CardHeader, PageHeader, Badge } from '@/components/ui';
import { ScenarioTriggers } from '@/components/scenario-triggers';
import { cn } from '@/lib/ui';

interface DemoUser { id: string; name: string; role: string; permissions: string[]; note?: string }
interface Resource { id: string; label: string; resourceType: string; perm: string; sensitive?: boolean }
interface LogEntry { at: string; kind: 'ok' | 'denied' | 'info'; text: string }

export default function WorkspacePage() {
  const [users, setUsers] = useState<DemoUser[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [current, setCurrent] = useState<DemoUser | null>(null);
  const [log, setLog] = useState<LogEntry[]>([]);
  const clientRef = useRef<TraceGuardClient | null>(null);

  useEffect(() => {
    fetch('/api/gateway/workspace')
      .then((r) => r.json())
      .then((d) => {
        setUsers(d.users ?? []);
        setResources(d.resources ?? []);
      })
      .catch(() => undefined);
  }, []);

  function addLog(kind: LogEntry['kind'], text: string) {
    setLog((l) => [{ at: new Date().toLocaleTimeString(), kind, text }, ...l].slice(0, 50));
  }

  async function signIn(u: DemoUser) {
    const client = new TraceGuardClient(u.id);
    clientRef.current = client;
    setCurrent(u);
    const r = await client.emit('login');
    addLog('info', `Signed in as ${u.name} (${u.role}) — ${r.message}`);
  }

  async function act(action: string, resource?: Resource) {
    const client = clientRef.current;
    if (!client || !current) return;
    const r = await client.emit(action, resource?.id);
    if (r.granted === false) addLog('denied', `⛔ DENIED: ${action} ${resource?.label ?? ''} (needs "${r.requiredPermission}") — unauthorized-access event sent`);
    else addLog('ok', `✓ ${r.message}`);
  }

  function reset() {
    setCurrent(null);
    clientRef.current = null;
    setLog([]);
  }

  const allowed = (r: Resource) => current?.permissions.includes(r.perm);

  return (
    <div>
      <PageHeader
        title="Demo Workspace"
        description="A monitored sample business app. Every action emits a real event through TraceGuard's pipeline. Watch results on the Alerts and Event Explorer pages."
        action={
          <button onClick={reset} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs text-slate-300 hover:bg-slate-800">
            <RotateCcw className="h-3.5 w-3.5" /> Reset session
          </button>
        }
      />

      <Card className="mb-4">
        <CardHeader title="Sign in as a demo user" subtitle="Synthetic identities only — no real employee data" />
        <div className="flex flex-wrap gap-3 px-5 py-4">
          {users.map((u) => (
            <button
              key={u.id}
              onClick={() => signIn(u)}
              className={cn(
                'rounded-lg border px-4 py-3 text-left transition-colors',
                current?.id === u.id ? 'border-[#ef233c]/50 bg-[#ef233c]/10' : 'border-slate-800 bg-slate-900/40 hover:bg-slate-800/50',
                u.id === 'demo-compromised' && 'border-rose-500/30',
              )}
            >
              <div className="flex items-center gap-2 text-sm font-medium text-white">
                {u.id === 'demo-compromised' ? <Lock className="h-4 w-4 text-rose-400" /> : <LogIn className="h-4 w-4 text-slate-400" />}
                {u.name}
              </div>
              <div className="mt-0.5 text-[11px] capitalize text-slate-500">{u.role}</div>
              {u.note && <div className="mt-1 max-w-[180px] text-[10px] text-rose-400/80">{u.note}</div>}
            </button>
          ))}
        </div>
      </Card>

      {current && (
        <>
          <Card className="mb-4">
            <div className="flex items-center justify-between px-5 py-3 text-sm">
              <span className="text-slate-300">
                Acting as <b className="text-white">{current.name}</b>
                <span className="ml-2 text-xs text-slate-500">· {current.role} · can access: {current.permissions.join(', ')}</span>
              </span>
              <div className="flex gap-2">
                <button onClick={() => act('role_change')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"><UserCog className="h-3.5 w-3.5" /> Request admin role</button>
                <button onClick={() => act('permission_change')} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"><ShieldCheck className="h-3.5 w-3.5" /> Elevate permissions</button>
              </div>
            </div>
          </Card>

          <Card className="mb-4">
            <CardHeader title="Resources" subtitle="Locked items will emit an unauthorized-access event if you try them" />
            <div className="grid grid-cols-1 gap-3 px-5 py-4 md:grid-cols-2 xl:grid-cols-3">
              {resources.map((r) => {
                const ok = allowed(r);
                return (
                  <div key={r.id} className={cn('rounded-lg border p-3', ok ? 'border-slate-800 bg-slate-900/40' : 'border-rose-500/30 bg-rose-500/5')}>
                    <div className="flex items-center gap-2 text-sm font-medium text-white">
                      {ok ? '📂' : <Lock className="h-3.5 w-3.5 text-rose-400" />} {r.label}
                      {r.sensitive && <Badge className="ml-auto bg-amber-500/15 text-amber-300 ring-amber-500/30">sensitive</Badge>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">requires: {r.perm}{ok ? '' : ' · you lack access'}</div>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      <ActBtn icon={<FilePlus2 className="h-3 w-3" />} label="Open" onClick={() => act('open', r)} />
                      <ActBtn icon={<Pencil className="h-3 w-3" />} label="Modify" onClick={() => act('modify', r)} />
                      <ActBtn icon={<Download className="h-3 w-3" />} label="Download" onClick={() => act('download', r)} />
                      <ActBtn icon={<Upload className="h-3 w-3" />} label="Export" onClick={() => act('export', r)} danger={r.sensitive} />
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>
        </>
      )}

      <Card className="mb-4">
        <CardHeader title="Guided Scenarios" subtitle="Server-orchestrated sequences that flow through the real detection pipeline" />
        <div className="px-5 py-4"><ScenarioTriggers /></div>
      </Card>

      <Card>
        <CardHeader title="Activity Log" subtitle="This session's actions and the server's permission verdicts" />
        <div className="max-h-64 overflow-auto px-5 py-3 font-mono text-xs">
          {log.length === 0 ? (
            <span className="text-slate-600">Sign in and perform actions…</span>
          ) : (
            log.map((e, i) => (
              <div key={i} className={cn('py-0.5', e.kind === 'denied' ? 'text-rose-300' : e.kind === 'ok' ? 'text-emerald-300' : 'text-slate-400')}>
                <span className="text-slate-600">[{e.at}]</span> {e.text}
              </div>
            ))
          )}
        </div>
      </Card>

      <p className="mt-4 text-center text-[11px] text-slate-600">
        Actions here become real events. See them in the <Link href="/events" className="text-[#ef233c]">Event Explorer</Link> and resulting alerts on the <Link href="/alerts" className="text-[#ef233c]">Alerts</Link> page.
      </p>
    </div>
  );
}

function ActBtn({ icon, label, onClick, danger }: { icon: React.ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button onClick={onClick} className={cn('inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium', danger ? 'border-amber-500/30 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20' : 'border-slate-700 bg-slate-800/60 text-slate-200 hover:bg-slate-700')}>
      {icon} {label}
    </button>
  );
}

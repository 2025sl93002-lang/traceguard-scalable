'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutDashboard,
  ShieldAlert,
  Users,
  Boxes,
  ScrollText,
  Settings,
  Activity,
  ShieldCheck,
  AppWindow,
  Clock,
} from 'lucide-react';
import { cn } from '@/lib/ui';

const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/alerts', label: 'Alerts', icon: ShieldAlert },
  { href: '/timeline', label: 'Activity Timeline', icon: Clock },
  { href: '/users', label: 'Users & Behavior', icon: Users },
  { href: '/workspace', label: 'Demo Workspace', icon: AppWindow },
  { href: '/applications', label: 'Integrations', icon: Boxes },
  { href: '/events', label: 'Event Explorer', icon: ScrollText },
  { href: '/settings', label: 'Settings', icon: Settings },
  { href: '/system', label: 'System & Health', icon: Activity },
];

export function Sidebar() {
  const pathname = usePathname();
  return (
    <aside className="hidden w-64 shrink-0 flex-col border-r border-slate-800/60 bg-slate-950/60 px-4 py-6 lg:flex">
      <div className="mb-8 flex items-center gap-2.5 px-2">
        <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-sky-500 to-violet-600 shadow-lg shadow-sky-500/20">
          <ShieldCheck className="h-5 w-5 text-white" />
        </div>
        <div>
          <div className="text-sm font-semibold tracking-tight text-white">TraceGuard</div>
          <div className="text-[11px] text-slate-500">Behavioral Security</div>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1">
        {NAV.map((item) => {
          const active = item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                'group flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors',
                active
                  ? 'bg-slate-800/80 text-white ring-1 ring-slate-700'
                  : 'text-slate-400 hover:bg-slate-800/40 hover:text-slate-200',
              )}
            >
              <Icon className={cn('h-4 w-4', active ? 'text-sky-400' : 'text-slate-500 group-hover:text-slate-300')} />
              {item.label}
            </Link>
          );
        })}
      </nav>

      <div className="mt-6 rounded-lg border border-slate-800/60 bg-slate-900/40 p-3 text-[11px] leading-relaxed text-slate-500">
        An alert means activity warrants investigation — never a determination of guilt or intent.
      </div>
    </aside>
  );
}

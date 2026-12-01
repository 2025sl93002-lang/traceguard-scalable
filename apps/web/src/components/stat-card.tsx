import { cn } from '@/lib/ui';

export function StatCard({
  label,
  value,
  hint,
  icon,
  accent = 'sky',
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon?: React.ReactNode;
  accent?: 'sky' | 'violet' | 'emerald' | 'amber' | 'rose';
}) {
  const accents: Record<string, string> = {
    sky: 'from-sky-500/20 text-sky-300',
    violet: 'from-violet-500/20 text-violet-300',
    emerald: 'from-emerald-500/20 text-emerald-300',
    amber: 'from-amber-500/20 text-amber-300',
    rose: 'from-rose-500/20 text-rose-300',
  };
  return (
    <div className="rounded-xl border border-slate-800/60 bg-slate-900/40 p-4 shadow-sm backdrop-blur-sm">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        {icon && (
          <span className={cn('flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br to-transparent', accents[accent])}>
            {icon}
          </span>
        )}
      </div>
      <div className="mt-3 text-2xl font-semibold tracking-tight text-white">{value}</div>
      {hint && <div className="mt-1 text-[11px] text-slate-500">{hint}</div>}
    </div>
  );
}

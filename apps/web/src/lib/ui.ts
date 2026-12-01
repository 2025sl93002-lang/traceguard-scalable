import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export const SEVERITY_STYLES: Record<string, { label: string; className: string }> = {
  CRITICAL: { label: 'Critical', className: 'bg-rose-500/15 text-rose-300 ring-rose-500/30' },
  HIGH: { label: 'High', className: 'bg-orange-500/15 text-orange-300 ring-orange-500/30' },
  MEDIUM: { label: 'Medium', className: 'bg-amber-500/15 text-amber-300 ring-amber-500/30' },
  LOW: { label: 'Low', className: 'bg-sky-500/15 text-sky-300 ring-sky-500/30' },
  INFO: { label: 'Info', className: 'bg-slate-500/15 text-slate-300 ring-slate-500/30' },
};

export const STATUS_STYLES: Record<string, string> = {
  NEW: 'bg-sky-500/15 text-sky-300 ring-sky-500/30',
  INVESTIGATING: 'bg-amber-500/15 text-amber-300 ring-amber-500/30',
  CONFIRMED: 'bg-rose-500/15 text-rose-300 ring-rose-500/30',
  FALSE_POSITIVE: 'bg-slate-500/15 text-slate-300 ring-slate-500/30',
  RESOLVED: 'bg-emerald-500/15 text-emerald-300 ring-emerald-500/30',
};

/** Compact relative time, e.g. "3m ago", "2h ago", "5d ago". */
export function timeAgo(iso: string): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const diff = Date.now() - then;
  const abs = Math.abs(diff);
  const suffix = diff >= 0 ? 'ago' : 'from now';
  const units: [number, string][] = [
    [86400000, 'd'],
    [3600000, 'h'],
    [60000, 'm'],
    [1000, 's'],
  ];
  for (const [ms, label] of units) {
    if (abs >= ms) return `${Math.floor(abs / ms)}${label} ${suffix}`;
  }
  return 'just now';
}

'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Check, Loader2, MessageSquarePlus } from 'lucide-react';

const TRANSITIONS: Record<string, string[]> = {
  NEW: ['INVESTIGATING', 'FALSE_POSITIVE'],
  INVESTIGATING: ['CONFIRMED', 'FALSE_POSITIVE'],
  CONFIRMED: ['RESOLVED'],
  FALSE_POSITIVE: ['RESOLVED'],
  RESOLVED: [],
};

const LABELS: Record<string, string> = {
  INVESTIGATING: 'Start investigating',
  CONFIRMED: 'Confirm',
  FALSE_POSITIVE: 'Mark false positive',
  RESOLVED: 'Resolve',
};

export function AlertActions({ alertId, status }: { alertId: string; status: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const next = TRANSITIONS[status] ?? [];

  function changeStatus(to: string) {
    setError(null);
    start(async () => {
      const res = await fetch(`/api/gateway/alerts/${alertId}/status`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: to }),
      });
      if (!res.ok) {
        setError((await res.json().catch(() => ({})))?.error ?? 'Failed to update status');
        return;
      }
      router.refresh();
    });
  }

  if (next.length === 0) {
    return <p className="text-xs text-slate-500">This alert is resolved — no further actions.</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {next.map((to) => (
          <button
            key={to}
            disabled={pending}
            onClick={() => changeStatus(to)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/60 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
            {LABELS[to] ?? to}
          </button>
        ))}
      </div>
      {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
    </div>
  );
}

export function FeedbackForm({ alertId }: { alertId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [analyst, setAnalyst] = useState('');
  const [comment, setComment] = useState('');
  const [falsePositive, setFalsePositive] = useState(false);
  const [done, setDone] = useState(false);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!analyst || !comment) return;
    start(async () => {
      const res = await fetch(`/api/gateway/alerts/${alertId}/feedback`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ analyst, comment, falsePositive }),
      });
      if (res.ok) {
        setComment('');
        setDone(true);
        router.refresh();
        setTimeout(() => setDone(false), 2000);
      }
    });
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <input
        value={analyst}
        onChange={(e) => setAnalyst(e.target.value)}
        placeholder="Analyst name"
        className="w-full rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:border-[#ef233c]/60 focus:outline-none"
      />
      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Investigation note…"
        rows={3}
        className="w-full rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2 text-sm text-slate-200 placeholder:text-slate-600 focus:border-[#ef233c]/60 focus:outline-none"
      />
      <label className="flex items-center gap-2 text-xs text-slate-400">
        <input type="checkbox" checked={falsePositive} onChange={(e) => setFalsePositive(e.target.checked)} className="accent-[#ef233c]" />
        Flag as false positive
      </label>
      <button
        disabled={pending || !analyst || !comment}
        className="inline-flex items-center gap-1.5 rounded-lg bg-[#ef233c] px-3 py-2 text-xs font-medium text-white hover:bg-[#d11f33] disabled:opacity-50"
      >
        {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <MessageSquarePlus className="h-3.5 w-3.5" />}
        {done ? 'Added' : 'Add feedback'}
      </button>
    </form>
  );
}

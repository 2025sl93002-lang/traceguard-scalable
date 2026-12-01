import 'server-only';
import type { Alert, AnomalySignal, BehaviorProfile, RiskAssessment } from '@traceguard/shared-types';
import { serviceFetch, alertFetch } from './gateway';

/**
 * Server-side data layer for the dashboard. Every call is guarded so a single
 * unavailable service degrades to an empty/fallback value instead of crashing
 * the page. Alert-service reads go through the circuit breaker (alertFetch).
 */

function qs(params: Record<string, string | number | undefined>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') sp.set(k, String(v));
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export interface Paged<T> {
  items: T[];
  total: number;
  degraded?: boolean;
}

export async function listAlerts(params: {
  status?: string;
  severity?: string;
  q?: string;
  userId?: string;
  limit?: number;
  offset?: number;
}): Promise<Paged<Alert>> {
  return alertFetch<Paged<Alert>>(`/api/v1/alerts${qs(params)}`, { items: [], total: 0 });
}

export async function getAlert(id: string): Promise<Alert | null> {
  try {
    return await serviceFetch<Alert>('alerts', `/api/v1/alerts/${id}`);
  } catch {
    return null;
  }
}

export async function alertStats(): Promise<{ total: number; byStatus: Record<string, number>; bySeverity: Record<string, number> }> {
  return alertFetch('/api/v1/alerts/stats', { total: 0, byStatus: {}, bySeverity: {} });
}

export async function listAnomalies(params: { userId?: string; limit?: number; offset?: number }): Promise<Paged<AnomalySignal>> {
  try {
    return await serviceFetch<Paged<AnomalySignal>>('analytics', `/api/v1/anomalies${qs(params)}`);
  } catch {
    return { items: [], total: 0, degraded: true };
  }
}

export async function listProfiles(): Promise<BehaviorProfile[]> {
  try {
    const res = await serviceFetch<{ items: BehaviorProfile[] }>('analytics', '/api/v1/profiles');
    return res.items;
  } catch {
    return [];
  }
}

export async function behaviorSummary(userId: string): Promise<{
  userId: string;
  coldStart: boolean;
  profile: BehaviorProfile;
  recentAnomalies: AnomalySignal[];
} | null> {
  try {
    return await serviceFetch('analytics', `/api/v1/behavior-summary/${encodeURIComponent(userId)}`);
  } catch {
    return null;
  }
}

export async function riskForUser(userId: string): Promise<RiskAssessment[]> {
  try {
    const res = await serviceFetch<{ items: RiskAssessment[] }>('risk', `/api/v1/risk/users/${encodeURIComponent(userId)}`);
    return res.items;
  } catch {
    return [];
  }
}

export async function recentRiskAssessments(limit = 100): Promise<RiskAssessment[]> {
  try {
    const res = await serviceFetch<{ items: RiskAssessment[] }>('risk', `/api/v1/risk/events?limit=${limit}`);
    return res.items;
  } catch {
    return [];
  }
}

export async function listEvents(params: { applicationId?: string; userId?: string; limit?: number; offset?: number }): Promise<Paged<import('@traceguard/shared-types').BehavioralEvent>> {
  try {
    return await serviceFetch('ingestion', `/api/v1/events${qs(params)}`);
  } catch {
    return { items: [], total: 0, degraded: true };
  }
}

/** Highest current risk per user, derived from recent assessments. */
export async function topRiskUsers(limit = 5): Promise<{ userId: string; score: number; severity: string }[]> {
  const assessments = await recentRiskAssessments(200);
  const byUser = new Map<string, { score: number; severity: string }>();
  for (const a of assessments) {
    const cur = byUser.get(a.userId);
    if (!cur || a.score > cur.score) byUser.set(a.userId, { score: a.score, severity: a.severity });
  }
  return [...byUser.entries()]
    .map(([userId, v]) => ({ userId, ...v }))
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);
}

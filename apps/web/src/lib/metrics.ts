import 'server-only';
import { serviceFetch, alertFetch, getServicesHealth } from './gateway';

export interface OverviewMetrics {
  monitoredApplications: number;
  activeUsers: number;
  eventsProcessed: number;
  anomaliesDetected: number;
  activeAlerts: number;
  criticalAlerts: number;
  averageRisk: number;
  alertsBySeverity: { severity: string; count: number }[];
  servicesUp: number;
  servicesTotal: number;
  degraded: boolean;
}

const EMPTY: OverviewMetrics = {
  monitoredApplications: 4,
  activeUsers: 0,
  eventsProcessed: 0,
  anomaliesDetected: 0,
  activeAlerts: 0,
  criticalAlerts: 0,
  averageRisk: 0,
  alertsBySeverity: [],
  servicesUp: 0,
  servicesTotal: 4,
  degraded: false,
};

/**
 * Aggregate dashboard metrics from the four services. Every downstream call is
 * individually guarded so a single unavailable service degrades gracefully to a
 * zero/empty value instead of failing the whole page.
 */
export async function getOverviewMetrics(): Promise<OverviewMetrics> {
  const metrics: OverviewMetrics = { ...EMPTY };

  const [ingestion, anomalies, riskSummary, alertStats, health, profiles] = await Promise.allSettled([
    serviceFetch<{ totalEvents: number }>('ingestion', '/api/v1/stats'),
    serviceFetch<{ total: number }>('analytics', '/api/v1/anomalies?limit=1'),
    serviceFetch<{ averageScore: number }>('risk', '/api/v1/risk/summary'),
    alertFetch<{ total: number; byStatus: Record<string, number>; bySeverity: Record<string, number> }>(
      '/api/v1/alerts/stats',
      { total: 0, byStatus: {}, bySeverity: {} },
    ),
    getServicesHealth(),
    serviceFetch<{ items: unknown[] }>('analytics', '/api/v1/profiles'),
  ]);

  if (ingestion.status === 'fulfilled') metrics.eventsProcessed = ingestion.value.totalEvents;
  if (anomalies.status === 'fulfilled') metrics.anomaliesDetected = anomalies.value.total;
  if (riskSummary.status === 'fulfilled') metrics.averageRisk = riskSummary.value.averageScore;
  if (profiles.status === 'fulfilled') metrics.activeUsers = profiles.value.items.length;

  if (alertStats.status === 'fulfilled') {
    const s = alertStats.value;
    const open = (s.byStatus.NEW ?? 0) + (s.byStatus.INVESTIGATING ?? 0);
    metrics.activeAlerts = open;
    metrics.criticalAlerts = s.bySeverity.CRITICAL ?? 0;
    metrics.alertsBySeverity = Object.entries(s.bySeverity).map(([severity, count]) => ({ severity, count }));
    if (s.degraded) metrics.degraded = true;
  }

  if (health.status === 'fulfilled') {
    metrics.servicesUp = health.value.filter((h) => h.status === 'ok').length;
    metrics.servicesTotal = health.value.length;
  }

  return metrics;
}

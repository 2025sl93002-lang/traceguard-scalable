import 'server-only';
import { CircuitBreaker, type CircuitSnapshot } from '@traceguard/shared-utils/circuit-breaker';

/**
 * Service registry for the BFF/gateway. In Docker Compose and Kubernetes these
 * resolve via service DNS names (never hardcoded IPs); locally they fall back to
 * localhost ports. The browser never sees these URLs — all traffic goes through
 * the Next.js API routes under /api/gateway/*.
 */
export const SERVICES = {
  ingestion: process.env.EVENT_INGESTION_URL ?? 'http://localhost:4001',
  analytics: process.env.ANALYTICS_URL ?? 'http://localhost:4002',
  risk: process.env.RISK_URL ?? 'http://localhost:4003',
  alerts: process.env.ALERT_URL ?? 'http://localhost:4004',
} as const;

export type ServiceName = keyof typeof SERVICES;

const DEFAULT_TIMEOUT_MS = Number(process.env.GATEWAY_TIMEOUT_MS ?? 3000);

/**
 * One circuit breaker guards the gateway → alert-service dependency (the
 * assignment's demonstration target). Config matches the spec defaults and is
 * overridable by env. A module-level singleton preserves state across requests.
 */
export const alertBreaker = new CircuitBreaker({
  name: 'gateway->alert-service',
  failureThreshold: Number(process.env.CB_FAILURE_THRESHOLD ?? 5),
  timeoutMs: Number(process.env.CB_TIMEOUT_MS ?? 3000),
  openDurationMs: Number(process.env.CB_OPEN_MS ?? 15000),
  halfOpenRecoveryAttempts: Number(process.env.CB_HALF_OPEN_ATTEMPTS ?? 2),
});

export function breakerSnapshots(): CircuitSnapshot[] {
  return [alertBreaker.snapshot];
}

/**
 * Fetch circuit-breaker snapshots that live inside downstream services (e.g. the
 * risk-correlation → threat-intel gRPC breaker). Returns [] if the service is
 * unreachable so the System page still renders the local gateway breaker.
 */
export async function remoteBreakerSnapshots(): Promise<CircuitSnapshot[]> {
  try {
    const { items } = await serviceFetch<{ items: CircuitSnapshot[] }>('risk', '/api/v1/risk/breakers');
    return items ?? [];
  } catch {
    return [];
  }
}

async function rawFetch(url: string, init?: RequestInit, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal, cache: 'no-store' });
  } finally {
    clearTimeout(timer);
  }
}

/** Call a downstream service and parse JSON. Throws on non-2xx. */
export async function serviceFetch<T>(
  service: ServiceName,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const url = `${SERVICES[service]}${path}`;
  const res = await rawFetch(url, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`${service} ${path} responded ${res.status}: ${body.slice(0, 200)}`);
  }
  return (await res.json()) as T;
}

/**
 * Call the alert service through the circuit breaker, returning `fallback`
 * (with a `degraded` flag) when the breaker is open or the call fails.
 */
export async function alertFetch<T extends object>(
  path: string,
  fallback: T,
  init?: RequestInit,
): Promise<T & { degraded?: boolean }> {
  return alertBreaker.execute<T & { degraded?: boolean }>(
    () => serviceFetch<T & { degraded?: boolean }>('alerts', path, init),
    () => ({ ...fallback, degraded: true }),
  );
}

export interface ServiceHealth {
  name: ServiceName;
  url: string;
  status: 'ok' | 'degraded' | 'down';
  detail?: unknown;
}

/** Aggregate /health across all four services for the System page. */
export async function getServicesHealth(): Promise<ServiceHealth[]> {
  const names = Object.keys(SERVICES) as ServiceName[];
  return Promise.all(
    names.map(async (name) => {
      try {
        const res = await rawFetch(`${SERVICES[name]}/health`, undefined, 2000);
        const detail = await res.json().catch(() => undefined);
        return { name, url: SERVICES[name], status: res.ok ? ('ok' as const) : ('degraded' as const), detail };
      } catch {
        return { name, url: SERVICES[name], status: 'down' as const };
      }
    }),
  );
}

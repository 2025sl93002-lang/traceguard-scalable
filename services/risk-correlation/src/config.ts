import { envInt, env } from '@traceguard/shared-utils';

export const config = {
  service: 'risk-correlation',
  port: envInt('PORT', 4003),
  databaseUrl: env('DATABASE_URL', 'postgres://traceguard:traceguard@localhost:5435/risk_db'),
  rabbitUrl: env('RABBITMQ_URL', 'amqp://traceguard:traceguard@localhost:5672'),
  /** Risk score (0..100) at or above which an alert is triggered. */
  alertThreshold: envInt('RISK_ALERT_THRESHOLD', 60),
  /** Correlation window: how far back signals are grouped per user+session. */
  correlationWindowMs: envInt('RISK_WINDOW_MS', 60 * 60 * 1000),
  /** gRPC address of the Python threat-intel service. */
  threatIntelAddr: env('THREAT_INTEL_ADDR', 'localhost:50051'),
  /** Circuit breaker guarding the synchronous gRPC call to threat-intel. */
  threatBreaker: {
    failureThreshold: envInt('THREAT_CB_FAILURE_THRESHOLD', 5),
    timeoutMs: envInt('THREAT_CB_TIMEOUT_MS', 2000),
    openDurationMs: envInt('THREAT_CB_OPEN_MS', 15000),
    halfOpenRecoveryAttempts: envInt('THREAT_CB_HALF_OPEN_ATTEMPTS', 2),
  },
} as const;

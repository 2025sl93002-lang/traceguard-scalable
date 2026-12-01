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
} as const;

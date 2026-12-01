import { envInt, env } from '@traceguard/shared-utils';

export const config = {
  service: 'behavior-analytics',
  port: envInt('PORT', 4002),
  databaseUrl: env('DATABASE_URL', 'postgres://traceguard:traceguard@localhost:5434/analytics_db'),
  rabbitUrl: env('RABBITMQ_URL', 'amqp://traceguard:traceguard@localhost:5672'),
  /** Minimum events before a user's baseline is trusted (cold-start threshold). */
  coldStartThreshold: envInt('ANALYTICS_COLD_START_THRESHOLD', 20),
} as const;

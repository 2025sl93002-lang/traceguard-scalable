import { envInt, env } from '@traceguard/shared-utils';

export const config = {
  service: 'event-ingestion',
  port: envInt('PORT', 4001),
  databaseUrl: env('DATABASE_URL', 'postgres://traceguard:traceguard@localhost:5433/ingestion_db'),
  rabbitUrl: env('RABBITMQ_URL', 'amqp://traceguard:traceguard@localhost:5672'),
  /** Demo API keys that connected applications present. Comma-separated. */
  apiKeys: env('INGESTION_API_KEYS', 'demo-key-crm,demo-key-hr,demo-key-coderepo,demo-key-docmgmt')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean),
  rateLimitPerMinute: envInt('INGESTION_RATE_LIMIT_PER_MIN', 600),
} as const;

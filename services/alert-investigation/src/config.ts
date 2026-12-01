import { envInt, env } from '@traceguard/shared-utils';

export const config = {
  service: 'alert-investigation',
  port: envInt('PORT', 4004),
  databaseUrl: env('DATABASE_URL', 'postgres://traceguard:traceguard@localhost:5436/alerts_db'),
  rabbitUrl: env('RABBITMQ_URL', 'amqp://traceguard:traceguard@localhost:5672'),
} as const;

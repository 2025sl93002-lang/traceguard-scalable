import {
  createLogger,
  createApp,
  finalizeApp,
  installGracefulShutdown,
  createPool,
  runMigrations,
  migrationsDir,
  pingDb,
  Broker,
  envBool,
} from '@traceguard/shared-utils';
import { MESSAGING } from '@traceguard/shared-contracts';
import { config } from './config.js';
import { InMemoryEventRepository, type EventRepository } from './repository.js';
import { PostgresEventRepository } from './pg-repository.js';
import { LoggingEventPublisher, type EventPublisher } from './publisher.js';
import { RabbitEventPublisher } from './rabbit-publisher.js';
import { createEventRouter } from './routes.js';

const logger = createLogger(config.service);
const useMemory = envBool('USE_MEMORY', false);

let repo: EventRepository;
let publisher: EventPublisher;
const cleanups: Array<() => Promise<void> | void> = [];
const healthChecks = [] as { name: string; check: () => Promise<boolean> | boolean }[];

if (useMemory) {
  logger.warn('USE_MEMORY=true — running without Postgres/RabbitMQ (dev/test mode)');
  repo = new InMemoryEventRepository();
  publisher = new LoggingEventPublisher(logger);
} else {
  const pool = createPool(config.databaseUrl);
  await runMigrations(pool, migrationsDir(import.meta.url), logger);
  repo = new PostgresEventRepository(pool);
  cleanups.push(() => pool.end());
  healthChecks.push({ name: 'postgres', check: () => pingDb(pool) });

  const broker = new Broker({
    url: config.rabbitUrl,
    service: config.service,
    exchange: MESSAGING.exchange,
    deadLetterExchange: MESSAGING.deadLetterExchange,
    retry: MESSAGING.retry,
    logger,
  });
  // Connect in the background so the server (and /health) comes up immediately.
  void broker.connect().catch((err) => logger.error({ err }, 'initial rabbitmq connect failed'));
  publisher = new RabbitEventPublisher(broker);
  cleanups.push(() => broker.close());
  healthChecks.push({ name: 'rabbitmq', check: () => broker.isConnected() });
}

const app = createApp({ service: config.service, logger, healthChecks });
app.use('/api/v1', createEventRouter(repo, publisher, logger));
app.get('/api/v1/stats', async (_req, res) => {
  res.json({ totalEvents: await repo.count() });
});
finalizeApp(app, logger);

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, `${config.service} listening`);
});

installGracefulShutdown(server, logger, cleanups);

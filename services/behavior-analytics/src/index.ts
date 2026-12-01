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
} from '@traceguard/shared-utils';
import { MESSAGING } from '@traceguard/shared-contracts';
import { config } from './config.js';
import { PgAnomalyStore, PgEventLog, PgProfileStore } from './pg-stores.js';
import { createAnalyticsRouter } from './routes.js';
import { registerAnalyticsConsumer } from './consumer.js';

const logger = createLogger(config.service);

const pool = createPool(config.databaseUrl);
await runMigrations(pool, migrationsDir(import.meta.url), logger);

const profiles = new PgProfileStore(pool);
const anomalies = new PgAnomalyStore(pool);
const eventLog = new PgEventLog(pool);

const broker = new Broker({
  url: config.rabbitUrl,
  service: config.service,
  exchange: MESSAGING.exchange,
  deadLetterExchange: MESSAGING.deadLetterExchange,
  retry: MESSAGING.retry,
  logger,
});
void broker
  .connect()
  .then(() => registerAnalyticsConsumer(broker, profiles, anomalies, eventLog, logger))
  .catch((err) => logger.error({ err }, 'rabbitmq setup failed'));

const app = createApp({
  service: config.service,
  logger,
  healthChecks: [
    { name: 'postgres', check: () => pingDb(pool) },
    { name: 'rabbitmq', check: () => broker.isConnected() },
  ],
});
app.use('/api/v1', createAnalyticsRouter(profiles, anomalies, eventLog));
finalizeApp(app, logger);

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, `${config.service} listening`);
});

installGracefulShutdown(server, logger, [() => broker.close(), () => pool.end()]);

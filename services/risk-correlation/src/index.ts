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
import { PgRiskStore } from './pg-store.js';
import { createRiskRouter } from './routes.js';
import { registerRiskConsumer } from './consumer.js';
import { ThreatIntelGateway } from './threat-client.js';

const logger = createLogger(config.service);

const pool = createPool(config.databaseUrl);
await runMigrations(pool, migrationsDir(import.meta.url), logger);
const store = new PgRiskStore(pool);
const threat = new ThreatIntelGateway(logger);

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
  .then(() => registerRiskConsumer(broker, store, threat, logger))
  .catch((err) => logger.error({ err }, 'rabbitmq setup failed'));

const app = createApp({
  service: config.service,
  logger,
  healthChecks: [
    { name: 'postgres', check: () => pingDb(pool) },
    { name: 'rabbitmq', check: () => broker.isConnected() },
  ],
});
app.use('/api/v1', createRiskRouter(store, threat));
finalizeApp(app, logger);

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, `${config.service} listening`);
});

installGracefulShutdown(server, logger, [() => broker.close(), () => threat.close(), () => pool.end()]);

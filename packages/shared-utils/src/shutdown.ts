import type { Server } from 'node:http';
import type { Logger } from 'pino';

type Closable = () => Promise<void> | void;

/**
 * Register SIGTERM/SIGINT handlers that drain the HTTP server and run cleanup
 * callbacks (close DB pools, RabbitMQ channels) before exiting — enabling
 * graceful shutdown for rolling deploys and `kubectl delete pod`.
 */
export function installGracefulShutdown(server: Server, logger: Logger, cleanups: Closable[] = []): void {
  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, 'graceful shutdown initiated');

    const forceTimer = setTimeout(() => {
      logger.error('graceful shutdown timed out — forcing exit');
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    server.close(async () => {
      for (const c of cleanups) {
        try {
          await c();
        } catch (err) {
          logger.error({ err }, 'cleanup step failed');
        }
      }
      clearTimeout(forceTimer);
      logger.info('shutdown complete');
      process.exit(0);
    });
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

import { randomUUID } from 'node:crypto';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { pinoHttp } from 'pino-http';
import type { Logger } from 'pino';

export const CORRELATION_HEADER = 'x-correlation-id';

/** Error carrying an HTTP status code, thrown by handlers and mapped centrally. */
export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export interface HealthCheck {
  name: string;
  check: () => Promise<boolean> | boolean;
}

export interface CreateAppOptions {
  service: string;
  logger: Logger;
  /** Dependency checks surfaced on /health (e.g. db, rabbitmq). */
  healthChecks?: HealthCheck[];
  /** Expose /ready for readiness probes (defaults to same as health). */
  version?: string;
}

/**
 * Build a pre-wired Express app with: JSON parsing, correlation-id propagation,
 * structured request logging, and /health + /ready endpoints. Services add their
 * own routers on top and finish with `finalizeApp`.
 */
export function createApp(opts: CreateAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));

  // Correlation id: accept inbound or mint a new one, echo it back.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const incoming = req.header(CORRELATION_HEADER);
    const id = incoming && incoming.length > 0 ? incoming : randomUUID();
    (req as Request & { correlationId: string }).correlationId = id;
    res.setHeader(CORRELATION_HEADER, id);
    next();
  });

  app.use(
    pinoHttp({
      logger: opts.logger,
      genReqId: (req) => (req as Request & { correlationId?: string }).correlationId ?? randomUUID(),
      autoLogging: {
        ignore: (req) => req.url === '/health' || req.url === '/ready',
      },
    }),
  );

  const started = Date.now();

  app.get('/health', async (_req, res) => {
    const checks = await runHealthChecks(opts.healthChecks ?? []);
    const healthy = checks.every((c) => c.ok);
    res.status(healthy ? 200 : 503).json({
      status: healthy ? 'ok' : 'degraded',
      service: opts.service,
      version: opts.version ?? '0.1.0',
      uptimeSeconds: Math.floor((Date.now() - started) / 1000),
      checks,
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/ready', async (_req, res) => {
    const checks = await runHealthChecks(opts.healthChecks ?? []);
    const ready = checks.every((c) => c.ok);
    res.status(ready ? 200 : 503).json({ ready, checks });
  });

  return app;
}

async function runHealthChecks(checks: HealthCheck[]) {
  return Promise.all(
    checks.map(async (c) => {
      try {
        const ok = await c.check();
        return { name: c.name, ok };
      } catch (err) {
        return { name: c.name, ok: false, error: (err as Error).message };
      }
    }),
  );
}

/** Attach the 404 + central error handler. Call AFTER mounting all routers. */
export function finalizeApp(app: Express, logger: Logger): void {
  app.use((_req, res) => {
    res.status(404).json({ error: 'Not Found' });
  });

  app.use((err: unknown, req: Request, res: Response, _next: NextFunction) => {
    const correlationId = (req as Request & { correlationId?: string }).correlationId;
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message, details: err.details, correlationId });
      return;
    }
    // zod errors expose an `issues` array.
    if (err && typeof err === 'object' && 'issues' in err) {
      res.status(400).json({ error: 'Validation failed', details: (err as { issues: unknown }).issues, correlationId });
      return;
    }
    logger.error({ err, correlationId }, 'unhandled error');
    res.status(500).json({ error: 'Internal Server Error', correlationId });
  });
}

/** Wrap an async route handler so rejected promises reach the error middleware. */
export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res, next).catch(next);
  };
}

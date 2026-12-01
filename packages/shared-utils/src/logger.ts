import { pino, type Logger } from 'pino';

export type { Logger };

/**
 * Create a structured JSON logger. In development we pretty-print only if
 * pino-pretty is available; in containers we always emit JSON for log
 * aggregation.
 */
export function createLogger(service: string, level = process.env.LOG_LEVEL ?? 'info'): Logger {
  return pino({
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: {
      level: (label) => ({ level: label }),
    },
  });
}

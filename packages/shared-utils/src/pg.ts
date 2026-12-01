import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import pg from 'pg';
import type { Logger } from 'pino';

const { Pool } = pg;
export type { Pool } from 'pg';

/** Create a connection pool. Safe to call at boot even if the DB is not up yet. */
export function createPool(connectionString: string): pg.Pool {
  return new Pool({
    connectionString,
    max: Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

/** Lightweight readiness check for /health. */
export async function pingDb(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

/** Resolve a migrations directory relative to a service's module URL. */
export function migrationsDir(importMetaUrl: string, relative = '../migrations'): string {
  return fileURLToPath(new URL(relative, importMetaUrl));
}

/**
 * Apply all `*.sql` files in `dir` in lexical order, exactly once, inside a
 * transaction each, recording applied names in `_migrations`. Retries the
 * initial connection so a service can start slightly before its database and
 * self-heal once the DB becomes reachable (compose/k8s dependency ordering).
 */
export async function runMigrations(pool: pg.Pool, dir: string, logger: Logger): Promise<void> {
  await withRetry(() => pool.query('SELECT 1'), logger, 'postgres');

  await pool.query(`
    CREATE TABLE IF NOT EXISTS _migrations (
      name TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    const { rows } = await pool.query('SELECT 1 FROM _migrations WHERE name = $1', [file]);
    if (rows.length > 0) continue;

    const sql = readFileSync(join(dir, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(sql);
      await client.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      logger.info({ migration: file }, 'migration applied');
    } catch (err) {
      await client.query('ROLLBACK');
      logger.error({ err, migration: file }, 'migration failed');
      throw err;
    } finally {
      client.release();
    }
  }
}

/** Retry an async op with linear backoff until it succeeds (used for infra readiness). */
export async function withRetry<T>(
  op: () => Promise<T>,
  logger: Logger,
  label: string,
  attempts = 30,
  delayMs = 2000,
): Promise<T> {
  let lastErr: unknown;
  for (let i = 1; i <= attempts; i++) {
    try {
      return await op();
    } catch (err) {
      lastErr = err;
      logger.warn({ label, attempt: i, attempts }, `waiting for ${label}…`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

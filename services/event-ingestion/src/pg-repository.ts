import type { Pool } from '@traceguard/shared-utils';
import type { BehavioralEvent } from '@traceguard/shared-types';
import type { EventRepository } from './repository.js';

/** Postgres-backed event store (ingestion_db). Implements the same interface as the in-memory variant. */
export class PostgresEventRepository implements EventRepository {
  constructor(private readonly pool: Pool) {}

  async save(event: BehavioralEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO events
        (event_id, schema_version, occurred_at, application_id, user_id, user_role, session_id,
         event_type, action, resource, resource_type, source, correlation_id, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (event_id) DO NOTHING`,
      [
        event.eventId,
        event.schemaVersion,
        event.timestamp,
        event.applicationId,
        event.userId,
        event.userRole,
        event.sessionId,
        event.eventType,
        event.action,
        event.resource,
        event.resourceType,
        event.source,
        event.correlationId ?? null,
        event.metadata,
      ],
    );
  }

  async exists(eventId: string): Promise<boolean> {
    const { rows } = await this.pool.query('SELECT 1 FROM events WHERE event_id = $1', [eventId]);
    return rows.length > 0;
  }

  async get(eventId: string): Promise<BehavioralEvent | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM events WHERE event_id = $1', [eventId]);
    return rows[0] ? toEvent(rows[0]) : undefined;
  }

  async list(opts: { limit: number; offset: number; applicationId?: string; userId?: string }) {
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.applicationId) {
      params.push(opts.applicationId);
      where.push(`application_id = $${params.length}`);
    }
    if (opts.userId) {
      params.push(opts.userId);
      where.push(`user_id = $${params.length}`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const totalRes = await this.pool.query(`SELECT count(*)::int AS c FROM events ${clause}`, params);
    const total = totalRes.rows[0]?.c ?? 0;

    params.push(opts.limit, opts.offset);
    const { rows } = await this.pool.query(
      `SELECT * FROM events ${clause} ORDER BY ingested_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items: rows.map(toEvent), total };
  }

  async count(): Promise<number> {
    const { rows } = await this.pool.query('SELECT count(*)::int AS c FROM events');
    return rows[0]?.c ?? 0;
  }
}

function toEvent(row: Record<string, unknown>): BehavioralEvent {
  return {
    eventId: row.event_id as string,
    schemaVersion: row.schema_version as string,
    timestamp: new Date(row.occurred_at as string).toISOString(),
    applicationId: row.application_id as string,
    userId: row.user_id as string,
    userRole: row.user_role as string,
    sessionId: row.session_id as string,
    eventType: row.event_type as BehavioralEvent['eventType'],
    action: row.action as string,
    resource: row.resource as string,
    resourceType: row.resource_type as string,
    source: row.source as BehavioralEvent['source'],
    correlationId: (row.correlation_id as string) ?? undefined,
    metadata: (row.metadata as Record<string, unknown>) ?? {},
  };
}

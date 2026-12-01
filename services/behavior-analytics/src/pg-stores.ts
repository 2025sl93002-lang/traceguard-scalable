import type { Pool } from '@traceguard/shared-utils';
import type { AnomalySignal, BehavioralEvent, BehaviorProfile } from '@traceguard/shared-types';
import { config } from './config.js';

export class PgProfileStore {
  constructor(private readonly pool: Pool) {}

  async get(userId: string): Promise<BehaviorProfile | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM profiles WHERE user_id = $1', [userId]);
    return rows[0] ? toProfile(rows[0]) : undefined;
  }

  async all(): Promise<BehaviorProfile[]> {
    const { rows } = await this.pool.query('SELECT * FROM profiles ORDER BY last_seen DESC');
    return rows.map(toProfile);
  }

  /** Fold an event into the user's baseline (upsert). */
  async applyEvent(event: BehavioralEvent): Promise<void> {
    const hour = new Date(event.timestamp).getUTCHours();
    await this.pool.query(
      `INSERT INTO profiles (user_id, user_role, first_seen, last_seen, total_events, active_hours, known_resources, known_applications)
       VALUES ($1,$2,$3,$3,1,ARRAY[$4]::int[],ARRAY[$5]::text[],ARRAY[$6]::text[])
       ON CONFLICT (user_id) DO UPDATE SET
         user_role = EXCLUDED.user_role,
         last_seen = GREATEST(profiles.last_seen, EXCLUDED.last_seen),
         first_seen = LEAST(profiles.first_seen, EXCLUDED.first_seen),
         total_events = profiles.total_events + 1,
         active_hours = (
           SELECT array_agg(DISTINCT h) FROM unnest(profiles.active_hours || $4) AS h
         ),
         known_resources = (
           SELECT array_agg(DISTINCT r) FROM unnest(profiles.known_resources || $5) AS r
         ),
         known_applications = (
           SELECT array_agg(DISTINCT a) FROM unnest(profiles.known_applications || $6) AS a
         )`,
      [event.userId, event.userRole, event.timestamp, hour, event.resource, event.applicationId],
    );
  }

  /** Peer-group stats (total events) for a role, excluding the given user. */
  async peerStats(role: string, excludeUserId: string): Promise<{ mean: number; stdDev: number; n: number }> {
    const { rows } = await this.pool.query(
      `SELECT coalesce(avg(total_events),0)::float AS mean,
              coalesce(stddev_pop(total_events),0)::float AS std,
              count(*)::int AS n
         FROM profiles WHERE user_role = $1 AND user_id <> $2`,
      [role, excludeUserId],
    );
    return { mean: Number(rows[0]?.mean ?? 0), stdDev: Number(rows[0]?.std ?? 0), n: rows[0]?.n ?? 0 };
  }
}

export class PgAnomalyStore {
  constructor(private readonly pool: Pool) {}

  async add(signal: AnomalySignal): Promise<void> {
    await this.pool.query(
      `INSERT INTO anomalies (id, user_id, user_role, application_id, session_id, type, score, severity, explanation, evidence, detected_at, contributing_event_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [
        signal.id,
        signal.userId,
        signal.userRole ?? 'unknown',
        signal.applicationId,
        signal.sessionId,
        signal.type,
        signal.score,
        signal.severity,
        signal.explanation,
        signal.evidence,
        signal.detectedAt,
        signal.contributingEventIds,
      ],
    );
  }

  async get(id: string): Promise<AnomalySignal | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM anomalies WHERE id = $1', [id]);
    return rows[0] ? toSignal(rows[0]) : undefined;
  }

  async list(opts: { userId?: string; limit: number; offset: number }): Promise<{ items: AnomalySignal[]; total: number }> {
    const params: unknown[] = [];
    let clause = '';
    if (opts.userId) {
      params.push(opts.userId);
      clause = `WHERE user_id = $${params.length}`;
    }
    const totalRes = await this.pool.query(`SELECT count(*)::int AS c FROM anomalies ${clause}`, params);
    params.push(opts.limit, opts.offset);
    const { rows } = await this.pool.query(
      `SELECT * FROM anomalies ${clause} ORDER BY detected_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items: rows.map(toSignal), total: totalRes.rows[0]?.c ?? 0 };
  }
}

/** Persist raw events (for history/sequence analysis) and idempotency bookkeeping. */
export class PgEventLog {
  constructor(private readonly pool: Pool) {}

  /** Returns false if this message was already processed (idempotency guard). */
  async markProcessed(messageId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      'INSERT INTO processed_messages (message_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [messageId],
    );
    return (rowCount ?? 0) > 0;
  }

  async record(event: BehavioralEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO seen_events (event_id, user_id, application_id, session_id, event_type, resource, occurred_at, metadata)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (event_id) DO NOTHING`,
      [event.eventId, event.userId, event.applicationId, event.sessionId, event.eventType, event.resource, event.timestamp, event.metadata],
    );
  }

  /** Historical per-clock-hour event counts for a user (for frequency z-scores). */
  async hourlyCounts(userId: string): Promise<number[]> {
    const { rows } = await this.pool.query(
      `SELECT count(*)::float AS c FROM seen_events WHERE user_id = $1 GROUP BY date_trunc('hour', occurred_at)`,
      [userId],
    );
    return rows.map((r) => Number(r.c));
  }

  /** Count of a user's events within the clock-hour containing `atIso`. */
  async windowCount(userId: string, atIso: string): Promise<number> {
    const start = new Date(atIso);
    start.setUTCMinutes(0, 0, 0);
    const end = new Date(start.getTime() + 3600_000);
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS c FROM seen_events WHERE user_id = $1 AND occurred_at >= $2 AND occurred_at < $3`,
      [userId, start.toISOString(), end.toISOString()],
    );
    return rows[0]?.c ?? 0;
  }

  /** Ordered event types within a session (oldest → newest) for sequence detection. */
  async sessionEventTypes(userId: string, sessionId: string, limit = 50): Promise<string[]> {
    const { rows } = await this.pool.query(
      `SELECT event_type FROM seen_events WHERE user_id = $1 AND session_id = $2 ORDER BY occurred_at ASC LIMIT $3`,
      [userId, sessionId, limit],
    );
    return rows.map((r) => r.event_type as string);
  }
}

export function coldStartProfile(userId: string, userRole = 'unknown'): BehaviorProfile {
  const now = new Date().toISOString();
  return {
    userId,
    userRole,
    firstSeen: now,
    lastSeen: now,
    totalEvents: 0,
    hourlyRate: { mean: 0, stdDev: 0 },
    activeHours: [],
    knownResources: [],
    knownApplications: [],
    coldStart: true,
  };
}

function toProfile(row: Record<string, unknown>): BehaviorProfile {
  const total = Number(row.total_events ?? 0);
  return {
    userId: row.user_id as string,
    userRole: row.user_role as string,
    firstSeen: new Date(row.first_seen as string).toISOString(),
    lastSeen: new Date(row.last_seen as string).toISOString(),
    totalEvents: total,
    hourlyRate: { mean: 0, stdDev: 0 },
    activeHours: ((row.active_hours as number[]) ?? []).slice().sort((a, b) => a - b),
    knownResources: (row.known_resources as string[]) ?? [],
    knownApplications: (row.known_applications as string[]) ?? [],
    coldStart: total < config.coldStartThreshold,
  };
}

function toSignal(row: Record<string, unknown>): AnomalySignal {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    userRole: (row.user_role as string) ?? undefined,
    applicationId: row.application_id as string,
    sessionId: row.session_id as string,
    type: row.type as AnomalySignal['type'],
    score: Number(row.score),
    severity: row.severity as AnomalySignal['severity'],
    explanation: row.explanation as string,
    evidence: (row.evidence as Record<string, unknown>) ?? {},
    detectedAt: new Date(row.detected_at as string).toISOString(),
    contributingEventIds: (row.contributing_event_ids as string[]) ?? [],
  };
}

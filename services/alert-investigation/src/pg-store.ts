import { randomUUID } from 'node:crypto';
import type { Pool } from '@traceguard/shared-utils';
import type { Alert, AlertStatus, AlertTimelineEntry, Severity } from '@traceguard/shared-types';
import { canTransition, NotFoundError, type CreateAlertInput } from './store.js';

/** Postgres-backed alert store (alerts_db) with full lifecycle + timeline. */
export class PgAlertStore {
  constructor(private readonly pool: Pool) {}

  /** Idempotency guard; returns false if the message was already processed. */
  async markProcessed(messageId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      'INSERT INTO processed_messages (message_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [messageId],
    );
    return (rowCount ?? 0) > 0;
  }

  /** Create an alert idempotently (unique per riskAssessmentId). Returns existing on conflict. */
  async create(input: CreateAlertInput): Promise<Alert> {
    const now = new Date().toISOString();
    const id = randomUUID();
    const timeline: AlertTimelineEntry[] = [
      ...(input.timeline ?? []),
      { at: now, kind: 'STATUS_CHANGE', summary: 'Alert created with status NEW' },
    ];
    const { rows } = await this.pool.query(
      `INSERT INTO alerts (id, risk_assessment_id, user_id, user_role, application_ids, severity, risk_score, status, title, reason, evidence, timeline, created_at, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,'NEW',$8,$9,$10,$11,$12,$12)
       ON CONFLICT (risk_assessment_id) DO NOTHING
       RETURNING *`,
      [
        id,
        input.riskAssessmentId,
        input.userId,
        input.userRole,
        input.applicationIds,
        input.severity,
        Math.round(input.riskScore),
        input.title,
        input.reason,
        input.evidence,
        JSON.stringify(timeline),
        now,
      ],
    );
    if (rows[0]) return toAlert(rows[0]);
    // Conflict: an alert for this assessment already exists.
    const existing = await this.pool.query('SELECT * FROM alerts WHERE risk_assessment_id = $1', [input.riskAssessmentId]);
    return toAlert(existing.rows[0]);
  }

  async get(id: string): Promise<Alert | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM alerts WHERE id = $1', [id]);
    return rows[0] ? toAlert(rows[0]) : undefined;
  }

  async list(opts: {
    status?: AlertStatus;
    severity?: Severity;
    userId?: string;
    q?: string;
    limit: number;
    offset: number;
  }): Promise<{ items: Alert[]; total: number }> {
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.status) {
      params.push(opts.status);
      where.push(`status = $${params.length}`);
    }
    if (opts.severity) {
      params.push(opts.severity);
      where.push(`severity = $${params.length}`);
    }
    if (opts.userId) {
      params.push(opts.userId);
      where.push(`user_id = $${params.length}`);
    }
    if (opts.q) {
      params.push(`%${opts.q.toLowerCase()}%`);
      where.push(`(lower(title) LIKE $${params.length} OR lower(user_id) LIKE $${params.length})`);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const totalRes = await this.pool.query(`SELECT count(*)::int AS c FROM alerts ${clause}`, params);
    params.push(opts.limit, opts.offset);
    const { rows } = await this.pool.query(
      `SELECT * FROM alerts ${clause} ORDER BY created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );
    return { items: rows.map(toAlert), total: totalRes.rows[0]?.c ?? 0 };
  }

  async updateStatus(id: string, to: AlertStatus, note?: string): Promise<Alert> {
    const current = await this.get(id);
    if (!current) throw new NotFoundError(id);
    if (!canTransition(current.status, to)) {
      throw new InvalidTransitionError(current.status, to);
    }
    const now = new Date().toISOString();
    const entry: AlertTimelineEntry = {
      at: now,
      kind: 'STATUS_CHANGE',
      summary: `Status changed to ${to}${note ? `: ${note}` : ''}`,
    };
    const { rows } = await this.pool.query(
      `UPDATE alerts SET status = $2, updated_at = $3, timeline = timeline || $4::jsonb WHERE id = $1 RETURNING *`,
      [id, to, now, JSON.stringify([entry])],
    );
    return toAlert(rows[0]);
  }

  async addFeedback(id: string, input: { analyst: string; comment: string; falsePositive?: boolean }): Promise<Alert> {
    const current = await this.get(id);
    if (!current) throw new NotFoundError(id);
    const now = new Date().toISOString();
    const entry: AlertTimelineEntry = {
      at: now,
      kind: 'COMMENT',
      summary: `${input.analyst}: ${input.comment}`,
      detail: { falsePositive: input.falsePositive ?? false },
    };
    const { rows } = await this.pool.query(
      `UPDATE alerts SET updated_at = $2, timeline = timeline || $3::jsonb WHERE id = $1 RETURNING *`,
      [id, now, JSON.stringify([entry])],
    );
    return toAlert(rows[0]);
  }

  async stats(): Promise<{ total: number; byStatus: Record<string, number>; bySeverity: Record<string, number> }> {
    const total = await this.pool.query('SELECT count(*)::int AS c FROM alerts');
    const byStatusRows = await this.pool.query('SELECT status, count(*)::int AS c FROM alerts GROUP BY status');
    const bySeverityRows = await this.pool.query('SELECT severity, count(*)::int AS c FROM alerts GROUP BY severity');
    const byStatus: Record<string, number> = {};
    const bySeverity: Record<string, number> = {};
    for (const r of byStatusRows.rows) byStatus[r.status] = r.c;
    for (const r of bySeverityRows.rows) bySeverity[r.severity] = r.c;
    return { total: total.rows[0]?.c ?? 0, byStatus, bySeverity };
  }
}

export class InvalidTransitionError extends Error {
  constructor(from: AlertStatus, to: AlertStatus) {
    super(`Invalid transition ${from} → ${to}`);
    this.name = 'InvalidTransitionError';
  }
}

function toAlert(row: Record<string, unknown>): Alert {
  return {
    id: row.id as string,
    riskAssessmentId: row.risk_assessment_id as string,
    userId: row.user_id as string,
    userRole: row.user_role as string,
    applicationIds: (row.application_ids as string[]) ?? [],
    severity: row.severity as Severity,
    riskScore: Number(row.risk_score),
    status: row.status as AlertStatus,
    title: row.title as string,
    reason: row.reason as string,
    evidence: (row.evidence as Record<string, unknown>) ?? {},
    createdAt: new Date(row.created_at as string).toISOString(),
    updatedAt: new Date(row.updated_at as string).toISOString(),
    timeline: (row.timeline as AlertTimelineEntry[]) ?? [],
  };
}

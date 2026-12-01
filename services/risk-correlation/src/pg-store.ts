import type { Pool } from '@traceguard/shared-utils';
import type { AnomalySignal, RiskAssessment } from '@traceguard/shared-types';

/** Postgres-backed risk store (risk_db): signal buffer + persisted assessments. */
export class PgRiskStore {
  constructor(private readonly pool: Pool) {}

  /** Idempotency guard; returns false if the message was already processed. */
  async markProcessed(messageId: string): Promise<boolean> {
    const { rowCount } = await this.pool.query(
      'INSERT INTO processed_messages (message_id) VALUES ($1) ON CONFLICT DO NOTHING',
      [messageId],
    );
    return (rowCount ?? 0) > 0;
  }

  async bufferSignal(s: AnomalySignal): Promise<void> {
    await this.pool.query(
      `INSERT INTO signal_buffer
        (id, user_id, user_role, session_id, application_id, type, score, severity, explanation, evidence, detected_at, contributing_event_ids)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (id) DO NOTHING`,
      [
        s.id,
        s.userId,
        s.userRole ?? 'unknown',
        s.sessionId,
        s.applicationId,
        s.type,
        s.score,
        s.severity,
        s.explanation,
        s.evidence,
        s.detectedAt,
        s.contributingEventIds,
      ],
    );
  }

  /** Signals for a user+session within the correlation window. */
  async recentSignals(userId: string, sessionId: string, windowMs: number): Promise<AnomalySignal[]> {
    const since = new Date(Date.now() - windowMs).toISOString();
    const { rows } = await this.pool.query(
      `SELECT * FROM signal_buffer WHERE user_id = $1 AND session_id = $2 AND detected_at >= $3 ORDER BY detected_at ASC`,
      [userId, sessionId, since],
    );
    return rows.map(toSignal);
  }

  async saveAssessment(a: RiskAssessment): Promise<void> {
    await this.pool.query(
      `INSERT INTO assessments (id, user_id, session_id, application_ids, score, severity, factors, sequence, evaluated_at, should_alert)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        a.id,
        a.userId,
        a.sessionId,
        a.applicationIds,
        a.score,
        a.severity,
        JSON.stringify(a.factors),
        a.sequence,
        a.evaluatedAt,
        a.shouldAlert,
      ],
    );
  }

  async forUser(userId: string): Promise<RiskAssessment[]> {
    const { rows } = await this.pool.query('SELECT * FROM assessments WHERE user_id = $1 ORDER BY evaluated_at DESC', [userId]);
    return rows.map(toAssessment);
  }

  async forSession(sessionId: string): Promise<RiskAssessment[]> {
    const { rows } = await this.pool.query('SELECT * FROM assessments WHERE session_id = $1 ORDER BY evaluated_at DESC', [sessionId]);
    return rows.map(toAssessment);
  }

  async recent(limit: number): Promise<RiskAssessment[]> {
    const { rows } = await this.pool.query('SELECT * FROM assessments ORDER BY evaluated_at DESC LIMIT $1', [limit]);
    return rows.map(toAssessment);
  }

  /** Severities of prior alert-worthy assessments for a session (for alert de-duplication). */
  async alertedSeverities(userId: string, sessionId: string): Promise<string[]> {
    const { rows } = await this.pool.query(
      `SELECT severity FROM assessments WHERE user_id = $1 AND session_id = $2 AND should_alert = true`,
      [userId, sessionId],
    );
    return rows.map((r) => r.severity as string);
  }

  async get(id: string): Promise<RiskAssessment | undefined> {
    const { rows } = await this.pool.query('SELECT * FROM assessments WHERE id = $1', [id]);
    return rows[0] ? toAssessment(rows[0]) : undefined;
  }

  async summary(): Promise<{ totalAssessments: number; averageScore: number; bySeverity: Record<string, number> }> {
    const { rows } = await this.pool.query(
      `SELECT count(*)::int AS total, coalesce(avg(score),0)::float AS avg FROM assessments`,
    );
    const sev = await this.pool.query('SELECT severity, count(*)::int AS c FROM assessments GROUP BY severity');
    const bySeverity: Record<string, number> = {};
    for (const r of sev.rows) bySeverity[r.severity] = r.c;
    return {
      totalAssessments: rows[0]?.total ?? 0,
      averageScore: Math.round((rows[0]?.avg ?? 0) * 10) / 10,
      bySeverity,
    };
  }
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

function toAssessment(row: Record<string, unknown>): RiskAssessment {
  return {
    id: row.id as string,
    userId: row.user_id as string,
    sessionId: row.session_id as string,
    applicationIds: (row.application_ids as string[]) ?? [],
    score: Number(row.score),
    severity: row.severity as RiskAssessment['severity'],
    factors: (row.factors as RiskAssessment['factors']) ?? [],
    sequence: (row.sequence as string[]) ?? [],
    evaluatedAt: new Date(row.evaluated_at as string).toISOString(),
    shouldAlert: Boolean(row.should_alert),
  };
}

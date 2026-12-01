import type { Broker, Logger } from '@traceguard/shared-utils';
import { MESSAGING } from '@traceguard/shared-contracts';
import type { AlertTimelineEntry, RiskAssessment } from '@traceguard/shared-types';
import type { PgAlertStore } from './pg-store.js';

interface RiskEvaluatedPayload {
  assessment: RiskAssessment;
  userRole: string;
  title: string;
  reason: string;
  signals: { type: string; explanation: string; detectedAt: string }[];
}

/**
 * Consumes `risk.evaluated` and opens an alert (idempotent — one alert per risk
 * assessment). The signal explanations become the alert's evidence timeline.
 */
export function registerAlertConsumer(broker: Broker, store: PgAlertStore, logger: Logger): Promise<void> {
  return broker.consume(MESSAGING.queues.alertInvestigation, async (envelope) => {
    const fresh = await store.markProcessed(envelope.messageId);
    if (!fresh) return;

    const payload = envelope.payload as RiskEvaluatedPayload;
    const a = payload.assessment;

    const timeline: AlertTimelineEntry[] = payload.signals.map((s) => ({
      at: s.detectedAt,
      kind: 'SIGNAL',
      summary: s.explanation,
      detail: { type: s.type },
    }));

    const alert = await store.create({
      riskAssessmentId: a.id,
      userId: a.userId,
      userRole: payload.userRole,
      applicationIds: a.applicationIds,
      severity: a.severity,
      riskScore: a.score,
      title: payload.title,
      reason: payload.reason,
      evidence: { factors: a.factors, sequence: a.sequence, sessionId: a.sessionId },
      timeline,
    });

    logger.info({ alertId: alert.id, userId: a.userId, severity: a.severity }, 'alert created from risk.evaluated');
  });
}

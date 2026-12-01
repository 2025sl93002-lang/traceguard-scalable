import type { Broker, Logger } from '@traceguard/shared-utils';
import { MESSAGING } from '@traceguard/shared-contracts';
import type { AnomalySignal, RiskAssessment, Severity } from '@traceguard/shared-types';
import { config } from './config.js';
import { evaluateRisk } from './engine.js';
import type { PgRiskStore } from './pg-store.js';

const SEVERITY_RANK: Record<Severity, number> = { INFO: 0, LOW: 1, MEDIUM: 2, HIGH: 3, CRITICAL: 4 };

/** Payload published on `risk.evaluated` — carries everything the alert service needs. */
export interface RiskEvaluatedPayload {
  assessment: RiskAssessment;
  userRole: string;
  title: string;
  reason: string;
  signals: Pick<AnomalySignal, 'type' | 'explanation' | 'detectedAt'>[];
}

/**
 * Consumes `anomaly.detected`, buffers the signal, re-correlates all signals for
 * the user+session within the window, persists the assessment, and — when the
 * risk crosses the alert threshold — publishes `risk.evaluated`. Idempotent.
 */
export function registerRiskConsumer(broker: Broker, store: PgRiskStore, logger: Logger): Promise<void> {
  // prefetch=1: process signals for a session serially so the alert-escalation
  // de-duplication below is deterministic. Horizontal scale still comes from
  // running multiple competing consumer instances.
  return broker.consume(
    MESSAGING.queues.riskCorrelation,
    async (envelope) => {
      const fresh = await store.markProcessed(envelope.messageId);
      if (!fresh) return;

    const signal = envelope.payload as AnomalySignal;
    await store.bufferSignal(signal);

    // Prior alert level for this session (before folding in the new assessment).
    const priorSeverities = await store.alertedSeverities(signal.userId, signal.sessionId);
    const priorMaxRank = priorSeverities.reduce((max, s) => Math.max(max, SEVERITY_RANK[s as Severity] ?? 0), -1);

    const signals = await store.recentSignals(signal.userId, signal.sessionId, config.correlationWindowMs);
    const assessment = evaluateRisk({
      userId: signal.userId,
      sessionId: signal.sessionId,
      signals,
      alertThreshold: config.alertThreshold,
    });
    await store.saveAssessment(assessment);

    // Alert only on first threshold crossing or a severity escalation for this
    // session — otherwise an active incident would storm one alert per event.
    const escalated = SEVERITY_RANK[assessment.severity] > priorMaxRank;
    if (assessment.shouldAlert && escalated) {
      const top = assessment.factors
        .slice()
        .sort((a, b) => b.contribution - a.contribution)
        .slice(0, 3);
      const payload: RiskEvaluatedPayload = {
        assessment,
        userRole: signal.userRole ?? 'unknown',
        title: `${assessment.severity} behavioral risk for ${signal.userId}`,
        reason: top.map((f) => f.description).join(' · '),
        signals: signals.map((s) => ({ type: s.type, explanation: s.explanation, detectedAt: s.detectedAt })),
      };
      await broker.publish(MESSAGING.routingKeys.riskEvaluated, 'RiskEvaluated', payload, envelope.correlationId);
      logger.info(
        { userId: signal.userId, sessionId: signal.sessionId, score: assessment.score, severity: assessment.severity },
        'risk threshold crossed — alert published',
      );
      }
    },
    1,
  );
}

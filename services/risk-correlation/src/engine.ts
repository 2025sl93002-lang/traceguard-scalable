import { randomUUID } from 'node:crypto';
import type { AnomalySignal, RiskAssessment, RiskFactor, Severity } from '@traceguard/shared-types';

/** Default transparent weights per signal type. Configurable in Phase 3. */
const SIGNAL_WEIGHTS: Record<string, number> = {
  FREQUENCY_SPIKE: 15,
  OFF_HOURS_ACTIVITY: 10,
  NEW_RESOURCE_ACCESS: 12,
  UNUSUAL_SEQUENCE: 25,
  PEER_DEVIATION: 15,
  VOLUME_ANOMALY: 20,
  NEW_APPLICATION: 10,
  PERMISSION_CHANGE: 20,
  UNAUTHORIZED_ACCESS: 30,
  REPEATED_LOGIN_FAILURE: 25,
};

/** A classic compromise sequence; its presence adds a correlation bonus. */
const SUSPICIOUS_SEQUENCE = ['OFF_HOURS_ACTIVITY', 'PERMISSION_CHANGE', 'NEW_RESOURCE_ACCESS', 'VOLUME_ANOMALY'];

function severityFor(score: number): Severity {
  if (score >= 80) return 'CRITICAL';
  if (score >= 60) return 'HIGH';
  if (score >= 35) return 'MEDIUM';
  if (score >= 15) return 'LOW';
  return 'INFO';
}

export interface EvaluateInput {
  userId: string;
  sessionId: string;
  signals: AnomalySignal[];
  alertThreshold: number;
  /** Optional synchronous enrichment from the threat-intel gRPC service. */
  threat?: { score: number; reasons: string[] };
}

/**
 * Transparent, explainable risk scoring. Every point in the final score traces
 * back to a weighted signal or an explicit correlation bonus — no opaque or
 * AI-generated numbers. This is a deliberately simple baseline; Phase 3 extends
 * it with cross-application correlation and configurable rules.
 */
export function evaluateRisk(input: EvaluateInput): RiskAssessment {
  const factors: RiskFactor[] = [];
  const applicationIds = new Set<string>();

  for (const signal of input.signals) {
    applicationIds.add(signal.applicationId);
    const weight = SIGNAL_WEIGHTS[signal.type] ?? 10;
    const contribution = Math.round(weight * clamp01(signal.score));
    factors.push({
      signalType: signal.type,
      weight,
      contribution,
      description: signal.explanation,
    });
  }

  // Correlation bonus: an ordered suspicious sequence is riskier than the sum of its parts.
  const present = input.signals.map((s) => s.type);
  const sequenceMatch = SUSPICIOUS_SEQUENCE.filter((t) => present.includes(t as AnomalySignal['type']));
  if (sequenceMatch.length >= 3) {
    const bonus = 10 * (sequenceMatch.length - 2);
    factors.push({
      signalType: 'CORRELATED_SEQUENCE',
      weight: bonus,
      contribution: bonus,
      description: `Correlated suspicious sequence detected: ${sequenceMatch.join(' → ')}`,
    });
  }

  // Threat-intel enrichment (synchronous gRPC lookup, resolved by the caller).
  if (input.threat && input.threat.score > 0) {
    factors.push({
      signalType: 'THREAT_INTEL_MATCH',
      weight: input.threat.score,
      contribution: input.threat.score,
      description: input.threat.reasons.join(' · ') || 'Matched external threat-intel watchlist',
    });
  }

  const rawScore = factors.reduce((sum, f) => sum + f.contribution, 0);
  const score = Math.min(100, rawScore);
  const crossApp = applicationIds.size > 1;

  return {
    id: randomUUID(),
    userId: input.userId,
    sessionId: input.sessionId,
    applicationIds: [...applicationIds],
    score,
    severity: severityFor(score),
    factors,
    sequence: present,
    evaluatedAt: new Date().toISOString(),
    shouldAlert: score >= input.alertThreshold || (crossApp && score >= input.alertThreshold * 0.75),
  };
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

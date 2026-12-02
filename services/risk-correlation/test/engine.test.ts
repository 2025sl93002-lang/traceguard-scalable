import { describe, it, expect } from 'vitest';
import { evaluateRisk } from '../src/engine.js';
import type { AnomalySignal } from '@traceguard/shared-types';

function signal(partial: Partial<AnomalySignal> & Pick<AnomalySignal, 'type'>): AnomalySignal {
  return {
    id: Math.random().toString(36).slice(2),
    userId: 'user-1',
    applicationId: 'crm-demo',
    sessionId: 'session-1',
    score: 1,
    severity: 'MEDIUM',
    explanation: 'test',
    evidence: {},
    detectedAt: new Date().toISOString(),
    contributingEventIds: [],
    ...partial,
  };
}

describe('evaluateRisk', () => {
  it('scores a single low-weight signal below the alert threshold', () => {
    const r = evaluateRisk({
      userId: 'user-1',
      sessionId: 'session-1',
      alertThreshold: 60,
      signals: [signal({ type: 'OFF_HOURS_ACTIVITY', score: 0.5 })],
    });
    expect(r.score).toBeGreaterThan(0);
    expect(r.score).toBeLessThan(60);
    expect(r.shouldAlert).toBe(false);
    expect(r.severity).toMatch(/INFO|LOW|MEDIUM/);
  });

  it('adds a correlation bonus for a suspicious ordered sequence', () => {
    const base: AnomalySignal[] = [
      signal({ type: 'OFF_HOURS_ACTIVITY' }),
      signal({ type: 'PERMISSION_CHANGE' as AnomalySignal['type'] }),
      signal({ type: 'NEW_RESOURCE_ACCESS' }),
      signal({ type: 'VOLUME_ANOMALY' }),
    ];
    const withSeq = evaluateRisk({ userId: 'u', sessionId: 's', alertThreshold: 60, signals: base });
    expect(withSeq.factors.some((f) => f.signalType === 'CORRELATED_SEQUENCE')).toBe(true);
    expect(withSeq.score).toBeGreaterThanOrEqual(60);
    expect(withSeq.shouldAlert).toBe(true);
  });

  it('caps the score at 100', () => {
    const many = Array.from({ length: 12 }, () => signal({ type: 'UNUSUAL_SEQUENCE', score: 1 }));
    const r = evaluateRisk({ userId: 'u', sessionId: 's', alertThreshold: 60, signals: many });
    expect(r.score).toBeLessThanOrEqual(100);
  });

  it('flags cross-application activity', () => {
    const r = evaluateRisk({
      userId: 'u',
      sessionId: 's',
      alertThreshold: 60,
      signals: [
        signal({ type: 'VOLUME_ANOMALY', applicationId: 'crm-demo' }),
        signal({ type: 'NEW_RESOURCE_ACCESS', applicationId: 'hr-demo' }),
      ],
    });
    expect(r.applicationIds.sort()).toEqual(['crm-demo', 'hr-demo']);
  });

  it('adds a THREAT_INTEL_MATCH factor when a threat verdict is supplied', () => {
    const r = evaluateRisk({
      userId: 'acme:mallory',
      sessionId: 's',
      alertThreshold: 60,
      signals: [signal({ type: 'OFF_HOURS_ACTIVITY', score: 0.5 })],
      threat: { score: 30, reasons: ['user account acme:mallory flagged compromised in threat feed'] },
    });
    const factor = r.factors.find((f) => f.signalType === 'THREAT_INTEL_MATCH');
    expect(factor).toBeDefined();
    expect(factor?.contribution).toBe(30);
    expect(factor?.description).toContain('compromised');
  });

  it('ignores an empty threat verdict (graceful degradation)', () => {
    const r = evaluateRisk({
      userId: 'u',
      sessionId: 's',
      alertThreshold: 60,
      signals: [signal({ type: 'OFF_HOURS_ACTIVITY', score: 0.5 })],
      threat: { score: 0, reasons: [] },
    });
    expect(r.factors.some((f) => f.signalType === 'THREAT_INTEL_MATCH')).toBe(false);
  });
});

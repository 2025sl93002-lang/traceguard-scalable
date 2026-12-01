import { describe, it, expect } from 'vitest';
import { detect, type DetectionContext } from '../src/detector.js';
import type { BehavioralEvent, BehaviorProfile } from '@traceguard/shared-types';

function event(partial: Partial<BehavioralEvent> = {}): BehavioralEvent {
  return {
    eventId: Math.random().toString(36).slice(2),
    schemaVersion: '1.0',
    timestamp: '2026-11-20T10:30:00Z',
    applicationId: 'crm-demo',
    userId: 'user-1',
    userRole: 'sales',
    sessionId: 'sess-1',
    eventType: 'DATA_ACCESS',
    action: 'read',
    resource: 'customer_records',
    resourceType: 'customer',
    source: 'application',
    metadata: {},
    ...partial,
  };
}

function profile(partial: Partial<BehaviorProfile> = {}): BehaviorProfile {
  return {
    userId: 'user-1',
    userRole: 'sales',
    firstSeen: '2026-11-01T10:00:00Z',
    lastSeen: '2026-11-20T10:00:00Z',
    totalEvents: 100,
    hourlyRate: { mean: 2, stdDev: 1 },
    activeHours: [9, 10, 11, 14, 15],
    knownResources: ['customer_records', 'reports'],
    knownApplications: ['crm-demo'],
    coldStart: false,
    ...partial,
  };
}

function ctx(partial: Partial<DetectionContext> = {}): DetectionContext {
  return {
    profile: profile(),
    coldStartThreshold: 20,
    hourlyCounts: [2, 1, 3, 2, 2],
    currentWindowCount: 2,
    peer: { mean: 100, stdDev: 20, n: 5 },
    sessionTypes: ['DATA_ACCESS'],
    ...partial,
  };
}

describe('detect', () => {
  it('suppresses baseline-dependent signals during cold start but still flags permission changes', () => {
    const signals = detect(
      event({ eventType: 'PERMISSION_CHANGE', resource: 'admin_role', timestamp: '2026-11-20T03:00:00Z' }),
      ctx({ profile: profile({ totalEvents: 2, coldStart: true }) }),
    );
    const types = signals.map((s) => s.type);
    expect(types).toContain('PERMISSION_CHANGE');
    expect(types).not.toContain('OFF_HOURS_ACTIVITY');
    expect(types).not.toContain('NEW_RESOURCE_ACCESS');
  });

  it('flags off-hours activity and new resource access against a mature baseline', () => {
    const signals = detect(
      event({ timestamp: '2026-11-20T03:15:00Z', resource: 'secret_vault' }),
      ctx(),
    );
    const types = signals.map((s) => s.type);
    expect(types).toContain('OFF_HOURS_ACTIVITY');
    expect(types).toContain('NEW_RESOURCE_ACCESS');
  });

  it('flags a large export as a volume anomaly with evidence', () => {
    const [signal] = detect(event({ eventType: 'DATA_EXPORT', metadata: { recordCount: 4200 } }), ctx());
    expect(signal.type).toBe('VOLUME_ANOMALY');
    expect(signal.evidence.recordCount).toBe(4200);
    expect(signal.score).toBeGreaterThan(0.8);
  });

  it('detects a frequency spike via z-score', () => {
    const signals = detect(
      event(),
      ctx({ hourlyCounts: [2, 1, 2, 3, 2, 1, 2], currentWindowCount: 15 }),
    );
    const spike = signals.find((s) => s.type === 'FREQUENCY_SPIKE');
    expect(spike).toBeDefined();
    expect(Number(spike!.evidence.zScore)).toBeGreaterThan(2);
  });

  it('detects peer-group deviation', () => {
    const signals = detect(
      event(),
      ctx({ profile: profile({ totalEvents: 500 }), peer: { mean: 100, stdDev: 20, n: 8 } }),
    );
    expect(signals.map((s) => s.type)).toContain('PEER_DEVIATION');
  });

  it('detects a suspicious action sequence completing on the current event', () => {
    const signals = detect(
      event({ eventType: 'DATA_EXPORT', resource: 'customer_records', metadata: { recordCount: 10 } }),
      ctx({ sessionTypes: ['LOGIN', 'PERMISSION_CHANGE', 'DATA_ACCESS', 'DATA_EXPORT'] }),
    );
    const seq = signals.find((s) => s.type === 'UNUSUAL_SEQUENCE');
    expect(seq).toBeDefined();
    expect(seq!.explanation.toLowerCase()).toContain('export');
  });
});

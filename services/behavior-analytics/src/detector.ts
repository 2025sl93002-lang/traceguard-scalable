import { randomUUID } from 'node:crypto';
import type { AnomalySignal, BehavioralEvent, BehaviorProfile, Severity } from '@traceguard/shared-types';
import { mean, stdDev, zScore, zToScore, isOrderedSubsequence } from './stats.js';

export interface DetectionContext {
  /** Profile state BEFORE this event is folded in. */
  profile: BehaviorProfile;
  coldStartThreshold: number;
  /** Historical per-clock-hour event counts for this user. */
  hourlyCounts: number[];
  /** Event count in the clock-hour containing this event (incl. current). */
  currentWindowCount: number;
  /** Peer-group stats (same role) for total-events comparison. */
  peer: { mean: number; stdDev: number; n: number };
  /** Ordered event types in this session (oldest → newest, incl. current). */
  sessionTypes: string[];
}

/** Risky ordered event-type patterns (ordered subsequence within a session). */
const SEQUENCE_PATTERNS: { pattern: string[]; label: string }[] = [
  { pattern: ['PERMISSION_CHANGE', 'DATA_EXPORT'], label: 'privilege change followed by data export' },
  { pattern: ['PERMISSION_CHANGE', 'FILE_DOWNLOAD'], label: 'privilege change followed by file download' },
  { pattern: ['ROLE_CHANGE', 'DATA_EXPORT'], label: 'role change followed by data export' },
  { pattern: ['LOGIN_FAILURE', 'LOGIN_FAILURE', 'LOGIN'], label: 'repeated login failures then success' },
  { pattern: ['LOGIN', 'PERMISSION_CHANGE', 'DATA_EXPORT'], label: 'login → privilege change → export' },
];

function severityFromScore(score: number): Severity {
  if (score >= 0.85) return 'HIGH';
  if (score >= 0.6) return 'MEDIUM';
  if (score >= 0.3) return 'LOW';
  return 'INFO';
}

const hourOf = (ts: string): number => new Date(ts).getUTCHours();

/**
 * Transparent statistical + rule-based behavioral detection.
 *
 * Every signal carries a human-readable explanation and the evidence
 * (z-scores, baselines, observed values) used to derive its score. Nothing here
 * infers intent — signals describe observable deviations from a learned
 * baseline and peer group. Pure function: all inputs arrive via DetectionContext
 * so it is fully unit-testable.
 */
export function detect(event: BehavioralEvent, ctx: DetectionContext): AnomalySignal[] {
  const signals: AnomalySignal[] = [];
  const { profile, coldStartThreshold } = ctx;
  const coldStart = profile.totalEvents < coldStartThreshold;

  const emit = (
    type: AnomalySignal['type'],
    score: number,
    explanation: string,
    evidence: Record<string, unknown>,
  ): void => {
    signals.push({
      id: randomUUID(),
      userId: event.userId,
      userRole: event.userRole,
      applicationId: event.applicationId,
      sessionId: event.sessionId,
      type,
      score: Math.max(0, Math.min(1, score)),
      severity: severityFromScore(score),
      explanation,
      evidence,
      detectedAt: new Date().toISOString(),
      contributingEventIds: [event.eventId],
    });
  };

  // --- Always-on rules (meaningful regardless of baseline maturity) ---------

  // Unauthorized / forced access: the source app denied the action (the user
  // tried to reach a resource they lack permission for). Always high-signal.
  const authorized = (event.metadata as { authorized?: unknown }).authorized;
  if (authorized === false || event.action === 'denied' || event.action === 'forced') {
    const requiredPermission = (event.metadata as { requiredPermission?: unknown }).requiredPermission;
    emit(
      'UNAUTHORIZED_ACCESS',
      0.9,
      `Denied access attempt on "${event.resource}"${requiredPermission ? ` (requires ${String(requiredPermission)})` : ''} by ${event.userId}`,
      { resource: event.resource, requiredPermission: requiredPermission ?? null, authorized: false },
    );
  }

  if (event.eventType === 'PERMISSION_CHANGE' || event.eventType === 'ROLE_CHANGE') {
    emit('PERMISSION_CHANGE', 0.9, `${event.eventType} on ${event.resource} for ${event.userId}`, {
      eventType: event.eventType,
      resource: event.resource,
    });
  }

  // Repeated failed logins within the session (brute-force / credential stuffing).
  if (event.eventType === 'LOGIN') {
    const failures = ctx.sessionTypes.filter((t) => t === 'LOGIN_FAILURE').length;
    if (failures >= 3) {
      emit('REPEATED_LOGIN_FAILURE', Math.min(1, 0.6 + failures * 0.1), `${failures} failed login attempts before a successful login`, {
        failedAttempts: failures,
      });
    }
  }

  const recordCount = Number((event.metadata as { recordCount?: unknown }).recordCount ?? 0);
  if ((event.eventType === 'DATA_EXPORT' || event.eventType === 'FILE_DOWNLOAD') && recordCount > 500) {
    const score = Math.min(1, 0.5 + recordCount / 5000);
    emit('VOLUME_ANOMALY', score, `Large ${event.eventType.toLowerCase()} of ${recordCount} records from ${event.resource}`, {
      recordCount,
      threshold: 500,
    });
  }

  // --- Sequence anomaly (needs the session's ordered event types) -----------
  for (const { pattern, label } of SEQUENCE_PATTERNS) {
    // Only fire on the event that completes the pattern, to avoid re-emitting.
    if (pattern[pattern.length - 1] === event.eventType && isOrderedSubsequence(pattern, ctx.sessionTypes)) {
      emit('UNUSUAL_SEQUENCE', 0.8, `Suspicious action sequence in session: ${label}`, {
        pattern,
        observedSequence: ctx.sessionTypes.slice(-8),
      });
      break;
    }
  }

  // --- Baseline-dependent signals (suppressed during cold start) ------------
  if (!coldStart) {
    const hour = hourOf(event.timestamp);
    if (!profile.activeHours.includes(hour) && (hour < 6 || hour > 22)) {
      emit('OFF_HOURS_ACTIVITY', 0.6, `Activity at ${hour}:00 UTC, outside ${event.userId}'s usual active hours`, {
        hour,
        usualActiveHours: profile.activeHours,
      });
    }

    if (!profile.knownResources.includes(event.resource)) {
      emit('NEW_RESOURCE_ACCESS', 0.5, `First observed access to resource "${event.resource}"`, {
        resource: event.resource,
        knownResourceCount: profile.knownResources.length,
      });
    }

    if (!profile.knownApplications.includes(event.applicationId)) {
      emit('NEW_APPLICATION', 0.45, `First observed activity in application "${event.applicationId}"`, {
        applicationId: event.applicationId,
        knownApplications: profile.knownApplications,
      });
    }

    // Frequency spike: current-hour volume vs the user's historical hourly rate.
    if (ctx.currentWindowCount >= 5 && ctx.hourlyCounts.length >= 3) {
      const m = mean(ctx.hourlyCounts);
      const sd = stdDev(ctx.hourlyCounts);
      const z = zScore(ctx.currentWindowCount, m, sd);
      if (z > 2) {
        emit('FREQUENCY_SPIKE', zToScore(z), `Activity burst: ${ctx.currentWindowCount} events this hour vs baseline mean ${m.toFixed(1)}`, {
          observed: ctx.currentWindowCount,
          baselineMean: Number(m.toFixed(2)),
          baselineStdDev: Number(sd.toFixed(2)),
          zScore: Number(z.toFixed(2)),
        });
      }
    }

    // Peer-group deviation: user's total activity vs same-role peers.
    if (ctx.peer.n >= 3) {
      const z = zScore(profile.totalEvents, ctx.peer.mean, ctx.peer.stdDev);
      if (z > 2.5) {
        emit('PEER_DEVIATION', zToScore(z), `Activity volume far above ${profile.userRole} peers (${profile.totalEvents} vs peer mean ${ctx.peer.mean.toFixed(1)})`, {
          userTotal: profile.totalEvents,
          peerMean: Number(ctx.peer.mean.toFixed(2)),
          peerStdDev: Number(ctx.peer.stdDev.toFixed(2)),
          peerCount: ctx.peer.n,
          zScore: Number(z.toFixed(2)),
        });
      }
    }
  }

  return signals;
}

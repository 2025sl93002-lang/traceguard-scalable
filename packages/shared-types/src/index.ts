/**
 * @traceguard/shared-types
 *
 * Framework-agnostic TypeScript types shared across all TraceGuard services.
 * These describe the domain contracts (events, anomalies, risk, alerts) but
 * contain NO runtime validation logic — see @traceguard/shared-contracts for
 * the zod schemas that validate these shapes at service boundaries.
 */

/** Current version of the canonical event schema. Bump on breaking changes. */
export const EVENT_SCHEMA_VERSION = '1.0' as const;

/** Behavioral event types TraceGuard understands. Open set — services tolerate unknown types. */
export const EVENT_TYPES = [
  'LOGIN',
  'LOGOUT',
  'LOGIN_FAILURE',
  'DATA_ACCESS',
  'DATA_EXPORT',
  'PERMISSION_CHANGE',
  'RESOURCE_ACCESS',
  'RESOURCE_MODIFICATION',
  'API_CALL',
  'FILE_DOWNLOAD',
  'ROLE_CHANGE',
  'SESSION_ACTIVITY',
  'ADMIN_ACCESS',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

/** Logical source of an event. */
export type EventSource = 'application' | 'sdk' | 'webhook' | 'simulator';

/** The four demo applications TraceGuard monitors in the MVP. */
export const DEMO_APPLICATIONS = ['crm-demo', 'hr-demo', 'coderepo-demo', 'docmgmt-demo'] as const;
export type DemoApplicationId = (typeof DEMO_APPLICATIONS)[number];

export type IntegrationType = 'CRM' | 'HR' | 'CODE_REPOSITORY' | 'DOCUMENT_MANAGEMENT';

/**
 * The canonical normalized event. Every connected application's raw event is
 * mapped into this shape by the Event Ingestion Service before publishing.
 */
export interface BehavioralEvent {
  eventId: string;
  schemaVersion: string;
  /** ISO-8601 timestamp of when the activity occurred. */
  timestamp: string;
  applicationId: string;
  userId: string;
  userRole: string;
  sessionId: string;
  eventType: EventType;
  action: string;
  resource: string;
  resourceType: string;
  source: EventSource;
  /** Correlation id threaded through the whole pipeline for tracing. */
  correlationId?: string;
  /** Non-sensitive contextual metadata. Never store PII here. */
  metadata: Record<string, unknown>;
}

/** Event as accepted at the ingestion boundary (server fills defaults). */
export type BehavioralEventInput = Omit<
  BehavioralEvent,
  'eventId' | 'schemaVersion' | 'correlationId'
> & {
  eventId?: string;
  schemaVersion?: string;
};

// ---------------------------------------------------------------------------
// Analytics domain
// ---------------------------------------------------------------------------

export type AnomalySignalType =
  | 'FREQUENCY_SPIKE'
  | 'OFF_HOURS_ACTIVITY'
  | 'NEW_RESOURCE_ACCESS'
  | 'UNUSUAL_SEQUENCE'
  | 'PEER_DEVIATION'
  | 'VOLUME_ANOMALY'
  | 'NEW_APPLICATION'
  | 'PERMISSION_CHANGE'
  | 'UNAUTHORIZED_ACCESS'
  | 'REPEATED_LOGIN_FAILURE';

export type Severity = 'INFO' | 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

/** An explainable deviation detected by the Behavior Analytics Service. */
export interface AnomalySignal {
  id: string;
  userId: string;
  userRole?: string;
  applicationId: string;
  sessionId: string;
  type: AnomalySignalType;
  /** 0..1 normalized deviation score. */
  score: number;
  severity: Severity;
  /** Human-readable, evidence-backed explanation. No intent claims. */
  explanation: string;
  /** Structured evidence used to derive the score (e.g. zScore, baseline, observed). */
  evidence: Record<string, unknown>;
  detectedAt: string;
  /** The events that contributed to this signal. */
  contributingEventIds: string[];
}

/** A user's behavioral baseline, maintained over time. */
export interface BehaviorProfile {
  userId: string;
  userRole: string;
  firstSeen: string;
  lastSeen: string;
  totalEvents: number;
  /** Rolling mean events/hour and stddev used for z-scores. */
  hourlyRate: { mean: number; stdDev: number };
  /** Hours of day (0-23) where the user is typically active. */
  activeHours: number[];
  /** Resources the user has historically touched. */
  knownResources: string[];
  knownApplications: string[];
  /** True until enough events exist to trust the baseline. */
  coldStart: boolean;
}

// ---------------------------------------------------------------------------
// Risk domain
// ---------------------------------------------------------------------------

export interface RiskFactor {
  signalType: AnomalySignalType | 'CORRELATED_SEQUENCE' | 'THREAT_INTEL_MATCH';
  weight: number;
  contribution: number;
  description: string;
}

export interface RiskAssessment {
  id: string;
  userId: string;
  sessionId: string;
  applicationIds: string[];
  score: number; // 0..100
  severity: Severity;
  factors: RiskFactor[];
  /** The ordered signals/events forming a suspicious sequence, if any. */
  sequence: string[];
  evaluatedAt: string;
  shouldAlert: boolean;
}

// ---------------------------------------------------------------------------
// Alert domain
// ---------------------------------------------------------------------------

export const ALERT_STATUSES = [
  'NEW',
  'INVESTIGATING',
  'CONFIRMED',
  'FALSE_POSITIVE',
  'RESOLVED',
] as const;
export type AlertStatus = (typeof ALERT_STATUSES)[number];

export interface AlertTimelineEntry {
  at: string;
  kind: 'EVENT' | 'SIGNAL' | 'STATUS_CHANGE' | 'COMMENT';
  summary: string;
  detail?: Record<string, unknown>;
}

export interface Alert {
  id: string;
  riskAssessmentId: string;
  userId: string;
  userRole: string;
  applicationIds: string[];
  severity: Severity;
  riskScore: number;
  status: AlertStatus;
  title: string;
  reason: string;
  evidence: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  timeline: AlertTimelineEntry[];
}

// ---------------------------------------------------------------------------
// Messaging envelope (shared by RabbitMQ producers/consumers)
// ---------------------------------------------------------------------------

export interface MessageEnvelope<T> {
  messageId: string;
  type: string;
  version: string;
  correlationId: string;
  occurredAt: string;
  payload: T;
}

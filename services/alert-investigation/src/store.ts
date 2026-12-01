import type { Alert, AlertStatus, AlertTimelineEntry, Severity } from '@traceguard/shared-types';

/** Valid alert lifecycle transitions: NEW → INVESTIGATING → CONFIRMED/FALSE_POSITIVE → RESOLVED. */
const TRANSITIONS: Record<AlertStatus, AlertStatus[]> = {
  NEW: ['INVESTIGATING', 'FALSE_POSITIVE'],
  INVESTIGATING: ['CONFIRMED', 'FALSE_POSITIVE'],
  CONFIRMED: ['RESOLVED'],
  FALSE_POSITIVE: ['RESOLVED'],
  RESOLVED: [],
};

export function canTransition(from: AlertStatus, to: AlertStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export interface CreateAlertInput {
  riskAssessmentId: string;
  userId: string;
  userRole: string;
  applicationIds: string[];
  severity: Severity;
  riskScore: number;
  title: string;
  reason: string;
  evidence: Record<string, unknown>;
  timeline?: AlertTimelineEntry[];
}

export class NotFoundError extends Error {
  constructor(id: string) {
    super(`Alert ${id} not found`);
    this.name = 'NotFoundError';
  }
}

export type { Alert };

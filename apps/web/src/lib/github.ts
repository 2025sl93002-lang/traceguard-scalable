import 'server-only';
import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * GitHub webhook integration helpers (server-side only).
 *
 * The webhook secret is read from the environment and never returned to the
 * frontend. Signatures are verified with HMAC-SHA256 over the raw body.
 */
export const githubConfig = {
  owner: process.env.GITHUB_OWNER ?? '2025sl93002-lang',
  repo: process.env.GITHUB_REPO ?? '',
  secretConfigured: Boolean(process.env.GITHUB_WEBHOOK_SECRET),
};

/** In-process webhook delivery status surfaced on the Integrations page. */
export const webhookStatus: {
  totalReceived: number;
  lastEventType: string | null;
  lastEventAt: string | null;
  lastSignatureValid: boolean | null;
  lastDeliveryId: string | null;
  lastError: string | null;
} = {
  totalReceived: 0,
  lastEventType: null,
  lastEventAt: null,
  lastSignatureValid: null,
  lastDeliveryId: null,
  lastError: null,
};

/** Constant-time verification of GitHub's X-Hub-Signature-256 header. */
export function verifySignature(rawBody: string, signatureHeader: string | null): boolean {
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret || !signatureHeader) return false;
  const expected = 'sha256=' + createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signatureHeader);
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

type AnyPayload = Record<string, unknown> & {
  action?: string;
  sender?: { login?: string };
  repository?: { full_name?: string; name?: string };
};

export interface NormalizedEvent {
  eventId?: string;
  timestamp: string;
  applicationId: string;
  userId: string;
  userRole: string;
  sessionId: string;
  eventType: string;
  action: string;
  resource: string;
  resourceType: string;
  source: string;
  metadata: Record<string, unknown>;
}

/**
 * Map a GitHub webhook (event type + payload) into one or more canonical
 * TraceGuard events. Returns [] for event types we don't track. `deliveryId`
 * becomes the eventId for idempotency (ingestion dedups on eventId).
 */
export function normalizeGithubEvent(ghEvent: string, payload: AnyPayload, deliveryId: string | null): NormalizedEvent[] {
  const repo = payload.repository?.full_name ?? githubConfig.repo ?? 'unknown-repo';
  const actor = payload.sender?.login ?? 'unknown';
  const now = new Date().toISOString();
  const base = {
    timestamp: now,
    applicationId: `github:${repo}`,
    userId: `gh:${actor}`,
    userRole: 'developer',
    sessionId: `gh:${repo}`,
    source: 'webhook',
  };
  const mk = (eventType: string, action: string, resource: string, resourceType: string, metadata: Record<string, unknown>): NormalizedEvent => ({
    ...base,
    eventId: deliveryId ? uuidFromDelivery(deliveryId, action) : undefined,
    eventType,
    action,
    resource,
    resourceType,
    metadata: { ...metadata, repository: repo, actor, source: 'github' },
  });

  switch (ghEvent) {
    case 'push': {
      const commits = Array.isArray(payload.commits) ? payload.commits.length : 0;
      const ref = String(payload.ref ?? '');
      return [mk('RESOURCE_MODIFICATION', 'push', ref || repo, 'repo', { commits, ref })];
    }
    case 'pull_request': {
      const pr = (payload.pull_request as { number?: number; merged?: boolean } | undefined) ?? {};
      const action = payload.merged || pr.merged ? 'merged' : String(payload.action ?? 'updated');
      return [mk('RESOURCE_ACCESS', `pull_request_${action}`, `PR#${pr.number ?? '?'}`, 'pull_request', { number: pr.number, action })];
    }
    case 'issues': {
      const issue = (payload.issue as { number?: number } | undefined) ?? {};
      return [mk('RESOURCE_ACCESS', `issue_${payload.action ?? 'updated'}`, `issue#${issue.number ?? '?'}`, 'issue', { number: issue.number, action: payload.action })];
    }
    case 'create':
      return [mk('RESOURCE_MODIFICATION', `create_${payload.ref_type ?? 'ref'}`, String(payload.ref ?? ''), 'repo', { refType: payload.ref_type })];
    case 'delete':
      return [mk('RESOURCE_MODIFICATION', `delete_${payload.ref_type ?? 'ref'}`, String(payload.ref ?? ''), 'repo', { refType: payload.ref_type })];
    case 'release':
      return [mk('RESOURCE_MODIFICATION', `release_${payload.action ?? 'published'}`, repo, 'release', { action: payload.action })];
    case 'ping':
      return []; // GitHub's test ping — acknowledged, no event emitted.
    default:
      return [mk('API_CALL', ghEvent, repo, 'repo', { ghEvent, action: payload.action })];
  }
}

/** Deterministic UUID-ish id from the delivery id so retries dedup. */
function uuidFromDelivery(deliveryId: string, suffix: string): string {
  const h = createHmac('sha256', 'github-delivery').update(`${deliveryId}:${suffix}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

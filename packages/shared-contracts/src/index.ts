/**
 * @traceguard/shared-contracts
 *
 * Runtime validation (zod) for the canonical event schema and the RabbitMQ
 * messaging topology shared by every service. Importing the topology from one
 * place guarantees producers and consumers agree on exchange/queue/routing-key
 * names and keeps the services loosely coupled but contract-compatible.
 */
import { z } from 'zod';
import { EVENT_TYPES, EVENT_SCHEMA_VERSION } from '@traceguard/shared-types';

// ---------------------------------------------------------------------------
// Canonical event schema (validated at the ingestion boundary)
// ---------------------------------------------------------------------------

export const eventTypeSchema = z.enum(EVENT_TYPES);

export const behavioralEventInputSchema = z.object({
  eventId: z.string().uuid().optional(),
  schemaVersion: z.string().default(EVENT_SCHEMA_VERSION),
  timestamp: z
    .string()
    .datetime({ offset: true })
    .refine((ts) => {
      const t = Date.parse(ts);
      const now = Date.now();
      // Reject timestamps more than 5 min in the future or 30 days in the past.
      return t <= now + 5 * 60_000 && t >= now - 30 * 24 * 3600_000;
    }, 'timestamp out of acceptable range (must be within the last 30 days and not far in the future)'),
  applicationId: z.string().min(1).max(64),
  userId: z.string().min(1).max(128),
  userRole: z.string().min(1).max(64),
  sessionId: z.string().min(1).max(128),
  eventType: eventTypeSchema,
  action: z.string().min(1).max(64),
  resource: z.string().min(1).max(256),
  resourceType: z.string().min(1).max(64),
  source: z.enum(['application', 'sdk', 'webhook', 'simulator']).default('application'),
  metadata: z.record(z.unknown()).default({}),
});

export type BehavioralEventInputParsed = z.infer<typeof behavioralEventInputSchema>;

export const bulkEventInputSchema = z.object({
  events: z.array(behavioralEventInputSchema).min(1).max(1000),
});

/** Validate + return a parsed input, throwing a ZodError on failure. */
export function parseEventInput(data: unknown): BehavioralEventInputParsed {
  return behavioralEventInputSchema.parse(data);
}

// ---------------------------------------------------------------------------
// RabbitMQ topology — single source of truth for all services.
// ---------------------------------------------------------------------------

export const MESSAGING = {
  /** Topic exchange carrying every behavioral/pipeline message. */
  exchange: 'traceguard.events',
  exchangeType: 'topic' as const,
  /** Dead-letter exchange for messages that exhaust retries. */
  deadLetterExchange: 'traceguard.events.dlx',

  routingKeys: {
    eventIngested: 'event.ingested',
    anomalyDetected: 'anomaly.detected',
    riskEvaluated: 'risk.evaluated',
    alertRaised: 'alert.raised',
  },

  /** Each consumer binds a durable queue to the exchange with these keys. */
  queues: {
    analytics: {
      name: 'analytics.event-ingested',
      bindings: ['event.ingested'],
    },
    riskCorrelation: {
      name: 'risk.anomaly-detected',
      bindings: ['anomaly.detected'],
    },
    alertInvestigation: {
      name: 'alert.risk-evaluated',
      bindings: ['risk.evaluated'],
    },
  },

  /** Retry/backoff policy for consumers. */
  retry: {
    maxAttempts: 5,
    backoffMs: [1000, 5000, 15000, 30000, 60000],
  },
} as const;

export type RoutingKey = (typeof MESSAGING.routingKeys)[keyof typeof MESSAGING.routingKeys];

// ---------------------------------------------------------------------------
// Message envelope schema (versioned)
// ---------------------------------------------------------------------------

export const envelopeSchema = z.object({
  messageId: z.string(),
  type: z.string(),
  version: z.string(),
  correlationId: z.string(),
  occurredAt: z.string(),
  payload: z.unknown(),
});

export { EVENT_SCHEMA_VERSION };

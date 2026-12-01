import { randomUUID } from 'node:crypto';
import { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { behavioralEventInputSchema, bulkEventInputSchema, EVENT_SCHEMA_VERSION } from '@traceguard/shared-contracts';
import type { BehavioralEvent } from '@traceguard/shared-types';
import { asyncHandler, HttpError, type Logger } from '@traceguard/shared-utils';
import { config } from './config.js';
import type { EventRepository } from './repository.js';
import type { EventPublisher } from './publisher.js';

function requireApiKey(req: Request): void {
  const key = req.header('x-api-key');
  if (!key || !config.apiKeys.includes(key)) {
    throw new HttpError(401, 'Missing or invalid API key (x-api-key header)');
  }
}

function normalize(input: ReturnType<typeof behavioralEventInputSchema.parse>, correlationId: string): BehavioralEvent {
  return {
    eventId: input.eventId ?? randomUUID(),
    schemaVersion: input.schemaVersion ?? EVENT_SCHEMA_VERSION,
    timestamp: input.timestamp,
    applicationId: input.applicationId,
    userId: input.userId,
    userRole: input.userRole,
    sessionId: input.sessionId,
    eventType: input.eventType,
    action: input.action,
    resource: input.resource,
    resourceType: input.resourceType,
    source: input.source,
    correlationId,
    metadata: input.metadata,
  };
}

export function createEventRouter(repo: EventRepository, publisher: EventPublisher, logger: Logger): Router {
  const router = Router();

  const limiter = rateLimit({
    windowMs: 60_000,
    limit: config.rateLimitPerMinute,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Rate limit exceeded' },
  });

  // POST /api/v1/events — single event
  router.post(
    '/events',
    limiter,
    asyncHandler(async (req, res) => {
      requireApiKey(req);
      const input = behavioralEventInputSchema.parse(req.body);
      const correlationId = (req as Request & { correlationId: string }).correlationId;
      const event = normalize(input, correlationId);

      if (await repo.exists(event.eventId)) {
        res.status(200).json({ status: 'duplicate', eventId: event.eventId });
        return;
      }
      await repo.save(event);
      await publisher.publishEventIngested(event);
      res.status(201).json({ status: 'accepted', eventId: event.eventId });
    }),
  );

  // POST /api/v1/events/bulk — bulk ingestion
  router.post(
    '/events/bulk',
    limiter,
    asyncHandler(async (req, res) => {
      requireApiKey(req);
      const { events } = bulkEventInputSchema.parse(req.body);
      const correlationId = (req as Request & { correlationId: string }).correlationId;
      let accepted = 0;
      let duplicates = 0;
      for (const input of events) {
        const event = normalize(input, correlationId);
        if (await repo.exists(event.eventId)) {
          duplicates += 1;
          continue;
        }
        await repo.save(event);
        await publisher.publishEventIngested(event);
        accepted += 1;
      }
      logger.info({ accepted, duplicates }, 'bulk ingest complete');
      res.status(201).json({ status: 'accepted', accepted, duplicates, received: events.length });
    }),
  );

  // GET /api/v1/events — ingestion history (paginated)
  router.get(
    '/events',
    asyncHandler(async (req, res) => {
      const limit = Math.min(Number(req.query.limit ?? 50), 500);
      const offset = Number(req.query.offset ?? 0);
      const applicationId = req.query.applicationId as string | undefined;
      const userId = req.query.userId as string | undefined;
      const { items, total } = await repo.list({ limit, offset, applicationId, userId });
      res.json({ items, total, limit, offset });
    }),
  );

  // GET /api/v1/events/:id
  router.get(
    '/events/:id',
    asyncHandler(async (req, res) => {
      const event = await repo.get(req.params.id);
      if (!event) throw new HttpError(404, 'Event not found');
      res.json(event);
    }),
  );

  return router;
}

import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError } from '@traceguard/shared-utils';
import { ALERT_STATUSES } from '@traceguard/shared-types';
import { NotFoundError } from './store.js';
import { PgAlertStore, InvalidTransitionError } from './pg-store.js';

const statusSchema = z.object({
  status: z.enum(ALERT_STATUSES),
  note: z.string().max(1000).optional(),
});

const feedbackSchema = z.object({
  analyst: z.string().min(1).max(128),
  comment: z.string().min(1).max(2000),
  falsePositive: z.boolean().optional(),
});

const createSchema = z.object({
  riskAssessmentId: z.string(),
  userId: z.string(),
  userRole: z.string().default('unknown'),
  applicationIds: z.array(z.string()).default([]),
  severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  riskScore: z.number().min(0).max(100),
  title: z.string(),
  reason: z.string(),
  evidence: z.record(z.unknown()).default({}),
});

export function createAlertRouter(store: PgAlertStore): Router {
  const router = Router();

  router.get(
    '/alerts',
    asyncHandler(async (req, res) => {
      const limit = Math.min(Number(req.query.limit ?? 50), 500);
      const offset = Number(req.query.offset ?? 0);
      res.json(
        await store.list({
          status: req.query.status as never,
          severity: req.query.severity as never,
          userId: req.query.userId as string | undefined,
          q: req.query.q as string | undefined,
          limit,
          offset,
        }),
      );
    }),
  );

  router.post(
    '/alerts',
    asyncHandler(async (req, res) => {
      const input = createSchema.parse(req.body);
      res.status(201).json(await store.create(input));
    }),
  );

  router.get(
    '/alerts/stats',
    asyncHandler(async (_req, res) => {
      res.json(await store.stats());
    }),
  );

  router.get(
    '/alerts/:id',
    asyncHandler(async (req, res) => {
      const alert = await store.get(req.params.id);
      if (!alert) throw new HttpError(404, 'Alert not found');
      res.json(alert);
    }),
  );

  router.patch(
    '/alerts/:id/status',
    asyncHandler(async (req, res) => {
      const { status, note } = statusSchema.parse(req.body);
      try {
        res.json(await store.updateStatus(req.params.id, status, note));
      } catch (err) {
        if (err instanceof NotFoundError) throw new HttpError(404, err.message);
        if (err instanceof InvalidTransitionError) throw new HttpError(409, err.message);
        throw err;
      }
    }),
  );

  router.post(
    '/alerts/:id/feedback',
    asyncHandler(async (req, res) => {
      const input = feedbackSchema.parse(req.body);
      try {
        res.json(await store.addFeedback(req.params.id, input));
      } catch (err) {
        if (err instanceof NotFoundError) throw new HttpError(404, err.message);
        throw err;
      }
    }),
  );

  router.get(
    '/alerts/:id/timeline',
    asyncHandler(async (req, res) => {
      const alert = await store.get(req.params.id);
      if (!alert) throw new HttpError(404, 'Alert not found');
      res.json({ alertId: alert.id, timeline: alert.timeline });
    }),
  );

  return router;
}

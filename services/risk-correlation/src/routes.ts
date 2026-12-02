import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, HttpError } from '@traceguard/shared-utils';
import { config } from './config.js';
import { evaluateRisk } from './engine.js';
import type { PgRiskStore } from './pg-store.js';
import type { ThreatIntelGateway } from './threat-client.js';

const anomalySignalSchema = z.object({
  id: z.string(),
  userId: z.string(),
  userRole: z.string().optional(),
  applicationId: z.string(),
  sessionId: z.string(),
  type: z.enum([
    'FREQUENCY_SPIKE',
    'OFF_HOURS_ACTIVITY',
    'NEW_RESOURCE_ACCESS',
    'UNUSUAL_SEQUENCE',
    'PEER_DEVIATION',
    'VOLUME_ANOMALY',
    'NEW_APPLICATION',
    'PERMISSION_CHANGE',
    'UNAUTHORIZED_ACCESS',
    'REPEATED_LOGIN_FAILURE',
  ]),
  score: z.number().min(0).max(1),
  severity: z.enum(['INFO', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  explanation: z.string(),
  evidence: z.record(z.unknown()).default({}),
  detectedAt: z.string(),
  contributingEventIds: z.array(z.string()).default([]),
});

const evaluateSchema = z.object({
  userId: z.string().min(1),
  sessionId: z.string().min(1),
  signals: z.array(anomalySignalSchema).min(1),
});

export function createRiskRouter(store: PgRiskStore, threat: ThreatIntelGateway): Router {
  const router = Router();

  // Live circuit-breaker state for the dashboard /system page.
  router.get(
    '/risk/breakers',
    asyncHandler(async (_req, res) => {
      res.json({ items: [threat.snapshot()] });
    }),
  );

  // On-demand evaluation (used for demos/testing); the live path is the consumer.
  router.post(
    '/risk/evaluate',
    asyncHandler(async (req, res) => {
      const input = evaluateSchema.parse(req.body);
      const assessment = evaluateRisk({ ...input, alertThreshold: config.alertThreshold });
      await store.saveAssessment(assessment);
      res.status(201).json(assessment);
    }),
  );

  router.get(
    '/risk/users/:userId',
    asyncHandler(async (req, res) => {
      res.json({ items: await store.forUser(req.params.userId) });
    }),
  );

  router.get(
    '/risk/sessions/:sessionId',
    asyncHandler(async (req, res) => {
      res.json({ items: await store.forSession(req.params.sessionId) });
    }),
  );

  router.get(
    '/risk/events',
    asyncHandler(async (req, res) => {
      const limit = Math.min(Number(req.query.limit ?? 50), 500);
      res.json({ items: await store.recent(limit) });
    }),
  );

  router.get(
    '/risk/summary',
    asyncHandler(async (_req, res) => {
      const summary = await store.summary();
      res.json({ ...summary, alertThreshold: config.alertThreshold });
    }),
  );

  router.get(
    '/risk/:id',
    asyncHandler(async (req, res) => {
      const a = await store.get(req.params.id);
      if (!a) throw new HttpError(404, 'Risk assessment not found');
      res.json(a);
    }),
  );

  return router;
}

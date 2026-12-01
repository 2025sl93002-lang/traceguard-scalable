import { Router, type Request } from 'express';
import { asyncHandler, HttpError } from '@traceguard/shared-utils';
import { config } from './config.js';
import { PgAnomalyStore, PgEventLog, PgProfileStore, coldStartProfile } from './pg-stores.js';
import { mean, stdDev } from './stats.js';

export function createAnalyticsRouter(profiles: PgProfileStore, anomalies: PgAnomalyStore, eventLog: PgEventLog): Router {
  const router = Router();

  async function withHourlyRate<T extends { userId: string; hourlyRate: { mean: number; stdDev: number } }>(p: T): Promise<T> {
    const counts = await eventLog.hourlyCounts(p.userId);
    p.hourlyRate = { mean: Number(mean(counts).toFixed(2)), stdDev: Number(stdDev(counts).toFixed(2)) };
    return p;
  }

  router.get(
    '/profiles/:userId',
    asyncHandler(async (req, res) => {
      const profile = (await profiles.get(req.params.userId)) ?? coldStartProfile(req.params.userId);
      res.json(await withHourlyRate(profile));
    }),
  );

  router.get(
    '/anomalies',
    asyncHandler(async (req, res) => {
      const limit = Math.min(Number(req.query.limit ?? 50), 500);
      const offset = Number(req.query.offset ?? 0);
      const userId = req.query.userId as string | undefined;
      res.json(await anomalies.list({ userId, limit, offset }));
    }),
  );

  router.get(
    '/anomalies/:id',
    asyncHandler(async (req, res) => {
      const signal = await anomalies.get(req.params.id);
      if (!signal) throw new HttpError(404, 'Anomaly not found');
      res.json(signal);
    }),
  );

  router.get(
    '/behavior-summary/:userId',
    asyncHandler(async (req: Request, res) => {
      const userId = req.params.userId;
      const profile = (await profiles.get(userId)) ?? coldStartProfile(userId);
      await withHourlyRate(profile);
      const recent = await anomalies.list({ userId, limit: 10, offset: 0 });
      res.json({
        userId,
        coldStart: profile.coldStart,
        thresholds: { coldStart: config.coldStartThreshold },
        profile,
        recentAnomalies: recent.items,
      });
    }),
  );

  // Simple ranking used by the dashboard's "top-risk users" panel.
  router.get(
    '/profiles',
    asyncHandler(async (_req, res) => {
      res.json({ items: await profiles.all() });
    }),
  );

  return router;
}

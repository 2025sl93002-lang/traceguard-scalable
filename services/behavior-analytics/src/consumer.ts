import type { Broker, Logger } from '@traceguard/shared-utils';
import { MESSAGING } from '@traceguard/shared-contracts';
import type { AnomalySignal, BehavioralEvent } from '@traceguard/shared-types';
import { config } from './config.js';
import { detect } from './detector.js';
import { PgAnomalyStore, PgEventLog, PgProfileStore, coldStartProfile } from './pg-stores.js';

/**
 * Consumes `event.ingested`, records the raw event, builds a statistical
 * detection context (hourly rate, peer group, session sequence), runs
 * transparent detection against the user's prior baseline, persists any
 * anomaly signals, publishes `anomaly.detected`, then folds the event into the
 * baseline. Idempotent: a replayed message is acknowledged without reprocessing.
 */
export function registerAnalyticsConsumer(
  broker: Broker,
  profiles: PgProfileStore,
  anomalies: PgAnomalyStore,
  eventLog: PgEventLog,
  logger: Logger,
): Promise<void> {
  return broker.consume(MESSAGING.queues.analytics, async (envelope) => {
    const fresh = await eventLog.markProcessed(envelope.messageId);
    if (!fresh) {
      logger.debug({ messageId: envelope.messageId }, 'duplicate message — skipping');
      return;
    }

    const event = envelope.payload as BehavioralEvent;

    // Snapshot the baseline BEFORE this event is folded in.
    const priorProfile = (await profiles.get(event.userId)) ?? coldStartProfile(event.userId, event.userRole);

    // Record the raw event first so window/sequence context includes it.
    await eventLog.record(event);

    const [hourlyCounts, currentWindowCount, peer, sessionTypes] = await Promise.all([
      eventLog.hourlyCounts(event.userId),
      eventLog.windowCount(event.userId, event.timestamp),
      profiles.peerStats(event.userRole, event.userId),
      eventLog.sessionEventTypes(event.userId, event.sessionId),
    ]);

    const signals = detect(event, {
      profile: priorProfile,
      coldStartThreshold: config.coldStartThreshold,
      hourlyCounts,
      currentWindowCount,
      peer,
      sessionTypes,
    });

    for (const signal of signals) {
      await anomalies.add(signal);
      await broker.publish(MESSAGING.routingKeys.anomalyDetected, 'AnomalyDetected', signal, envelope.correlationId);
    }

    // Fold the event into the baseline last.
    await profiles.applyEvent(event);

    if (signals.length) {
      logger.info(
        { userId: event.userId, types: signals.map((s: AnomalySignal) => s.type) },
        'anomaly signals published',
      );
    }
  });
}

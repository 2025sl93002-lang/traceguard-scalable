import type { BehavioralEvent } from '@traceguard/shared-types';
import type { Logger } from '@traceguard/shared-utils';

/**
 * Publishing seam. Phase 1 ships a logging publisher so ingestion works
 * end-to-end without a broker; Phase 2 adds a RabbitMQ publisher (durable
 * exchange, persistent messages) behind this same interface.
 */
export interface EventPublisher {
  publishEventIngested(event: BehavioralEvent): Promise<void>;
  close(): Promise<void>;
  connected(): boolean;
}

export class LoggingEventPublisher implements EventPublisher {
  constructor(private readonly logger: Logger) {}

  async publishEventIngested(event: BehavioralEvent): Promise<void> {
    this.logger.debug({ eventId: event.eventId, type: event.eventType }, 'event.ingested (logging publisher)');
  }

  async close(): Promise<void> {
    /* no-op */
  }

  connected(): boolean {
    return true;
  }
}

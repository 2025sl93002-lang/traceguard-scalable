import { Broker } from '@traceguard/shared-utils';
import { MESSAGING } from '@traceguard/shared-contracts';
import type { BehavioralEvent } from '@traceguard/shared-types';
import type { EventPublisher } from './publisher.js';

/** RabbitMQ-backed publisher — emits `event.ingested` on the durable topic exchange. */
export class RabbitEventPublisher implements EventPublisher {
  constructor(private readonly broker: Broker) {}

  async publishEventIngested(event: BehavioralEvent): Promise<void> {
    await this.broker.publish(
      MESSAGING.routingKeys.eventIngested,
      'EventIngested',
      event,
      event.correlationId,
    );
  }

  async close(): Promise<void> {
    await this.broker.close();
  }

  connected(): boolean {
    return this.broker.isConnected();
  }
}

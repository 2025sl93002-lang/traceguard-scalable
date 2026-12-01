import { randomUUID } from 'node:crypto';
import amqp from 'amqplib';
import type { Logger } from 'pino';

// Robust to @types/amqplib's Connection/ChannelModel naming across versions.
type Conn = Awaited<ReturnType<typeof amqp.connect>>;
type Chan = Awaited<ReturnType<Conn['createChannel']>>;

export interface Envelope<T = unknown> {
  messageId: string;
  type: string;
  version: string;
  correlationId: string;
  occurredAt: string;
  payload: T;
}

export interface ConsumeQueue {
  name: string;
  bindings: readonly string[];
}

export interface BrokerConfig {
  url: string;
  service: string;
  exchange: string;
  deadLetterExchange: string;
  retry: { maxAttempts: number; backoffMs: readonly number[] };
  logger: Logger;
  /** Schema version stamped on outgoing envelopes. */
  version?: string;
}

type Registration = { queue: ConsumeQueue; handler: (env: Envelope) => Promise<void>; prefetch: number };

/**
 * A thin RabbitMQ wrapper implementing the TraceGuard messaging guarantees:
 * durable topic exchange + queues, persistent messages, manual consumer acks,
 * application-level retry with backoff, a dead-letter queue for poison
 * messages, and automatic reconnection that re-establishes all consumers.
 */
export class Broker {
  private connection?: Conn;
  private channel?: Chan;
  private connected = false;
  private closing = false;
  private readonly registrations: Registration[] = [];

  constructor(private readonly cfg: BrokerConfig) {}

  isConnected(): boolean {
    return this.connected;
  }

  async connect(): Promise<void> {
    const { logger, url } = this.cfg;
    this.connection = await amqp.connect(url);
    this.channel = await this.connection.createChannel();

    this.connection.on('error', (err: unknown) => logger.error({ err }, 'rabbitmq connection error'));
    this.connection.on('close', () => {
      this.connected = false;
      if (!this.closing) {
        logger.warn('rabbitmq connection closed — reconnecting in 2s');
        setTimeout(() => void this.reconnect(), 2000);
      }
    });

    await this.assertTopology();
    // Re-establish any consumers registered before a reconnect.
    for (const reg of this.registrations) await this.bindConsumer(reg);

    this.connected = true;
    logger.info('rabbitmq connected');
  }

  private async reconnect(): Promise<void> {
    try {
      await this.connect();
    } catch (err) {
      this.cfg.logger.error({ err }, 'rabbitmq reconnect failed — retrying in 2s');
      setTimeout(() => void this.reconnect(), 2000);
    }
  }

  private async assertTopology(): Promise<void> {
    const ch = this.channel!;
    await ch.assertExchange(this.cfg.exchange, 'topic', { durable: true });
    await ch.assertExchange(this.cfg.deadLetterExchange, 'topic', { durable: true });
    // Single catch-all dead-letter queue for poison messages.
    const dlq = `${this.cfg.exchange}.dead`;
    await ch.assertQueue(dlq, { durable: true });
    await ch.bindQueue(dlq, this.cfg.deadLetterExchange, '#');
  }

  /** Publish a persistent, versioned message. */
  async publish(routingKey: string, type: string, payload: unknown, correlationId?: string): Promise<void> {
    if (!this.channel) throw new Error('broker not connected');
    const envelope: Envelope = {
      messageId: randomUUID(),
      type,
      version: this.cfg.version ?? '1.0',
      correlationId: correlationId ?? randomUUID(),
      occurredAt: new Date().toISOString(),
      payload,
    };
    this.channel.publish(this.cfg.exchange, routingKey, Buffer.from(JSON.stringify(envelope)), {
      persistent: true,
      contentType: 'application/json',
      messageId: envelope.messageId,
      correlationId: envelope.correlationId,
      headers: { 'x-attempt': 1 },
    });
  }

  /** Register a durable consumer. Handler throwing triggers retry → DLQ. */
  async consume(queue: ConsumeQueue, handler: (env: Envelope) => Promise<void>, prefetch = 10): Promise<void> {
    const reg: Registration = { queue, handler, prefetch };
    this.registrations.push(reg);
    if (this.channel) await this.bindConsumer(reg);
  }

  private async bindConsumer(reg: Registration): Promise<void> {
    const ch = this.channel!;
    const { logger, exchange, deadLetterExchange, retry } = this.cfg;

    await ch.assertQueue(reg.queue.name, {
      durable: true,
      arguments: { 'x-dead-letter-exchange': deadLetterExchange },
    });
    for (const key of reg.queue.bindings) await ch.bindQueue(reg.queue.name, exchange, key);
    await ch.prefetch(reg.prefetch);

    await ch.consume(reg.queue.name, (msg) => {
      if (!msg) return;
      const routingKey = msg.fields.routingKey;
      const attempt = Number(msg.properties.headers?.['x-attempt'] ?? 1);
      let envelope: Envelope;
      try {
        envelope = JSON.parse(msg.content.toString()) as Envelope;
      } catch {
        logger.error({ queue: reg.queue.name }, 'unparseable message → dead-letter');
        ch.nack(msg, false, false);
        return;
      }

      reg
        .handler(envelope)
        .then(() => ch.ack(msg))
        .catch((err: unknown) => {
          if (attempt < retry.maxAttempts) {
            const delay = retry.backoffMs[Math.min(attempt - 1, retry.backoffMs.length - 1)] ?? 5000;
            logger.warn(
              { err, queue: reg.queue.name, attempt, delay },
              'handler failed — scheduling retry',
            );
            setTimeout(() => {
              try {
                ch.publish(exchange, routingKey, msg.content, {
                  ...msg.properties,
                  headers: { ...msg.properties.headers, 'x-attempt': attempt + 1 },
                });
              } catch (pubErr) {
                logger.error({ pubErr }, 'retry republish failed');
              }
            }, delay);
            ch.ack(msg); // original acked; retry is a fresh message
          } else {
            logger.error({ err, queue: reg.queue.name, attempt }, 'retries exhausted → dead-letter');
            ch.nack(msg, false, false); // routes to DLX → DLQ
          }
        });
    });

    logger.info({ queue: reg.queue.name, bindings: reg.queue.bindings }, 'consumer bound');
  }

  async close(): Promise<void> {
    this.closing = true;
    try {
      await this.channel?.close();
      await this.connection?.close();
    } catch {
      /* ignore */
    }
  }
}

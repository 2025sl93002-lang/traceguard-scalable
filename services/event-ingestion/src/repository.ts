import type { BehavioralEvent } from '@traceguard/shared-types';

/**
 * Storage seam for ingested events. Phase 1 ships an in-memory implementation
 * so the service is demonstrable without a database; Phase 2 adds a Postgres
 * implementation behind this same interface (no API changes needed).
 */
export interface EventRepository {
  save(event: BehavioralEvent): Promise<void>;
  /** Returns false if an event with this id (dedup key) already exists. */
  exists(eventId: string): Promise<boolean>;
  get(eventId: string): Promise<BehavioralEvent | undefined>;
  list(opts: { limit: number; offset: number; applicationId?: string; userId?: string }): Promise<{
    items: BehavioralEvent[];
    total: number;
  }>;
  count(): Promise<number>;
}

export class InMemoryEventRepository implements EventRepository {
  private readonly byId = new Map<string, BehavioralEvent>();
  private readonly order: string[] = [];

  async save(event: BehavioralEvent): Promise<void> {
    if (!this.byId.has(event.eventId)) this.order.push(event.eventId);
    this.byId.set(event.eventId, event);
  }

  async exists(eventId: string): Promise<boolean> {
    return this.byId.has(eventId);
  }

  async get(eventId: string): Promise<BehavioralEvent | undefined> {
    return this.byId.get(eventId);
  }

  async list(opts: { limit: number; offset: number; applicationId?: string; userId?: string }) {
    let ids = [...this.order].reverse(); // newest first
    let items = ids.map((id) => this.byId.get(id)!).filter(Boolean);
    if (opts.applicationId) items = items.filter((e) => e.applicationId === opts.applicationId);
    if (opts.userId) items = items.filter((e) => e.userId === opts.userId);
    const total = items.length;
    return { items: items.slice(opts.offset, opts.offset + opts.limit), total };
  }

  async count(): Promise<number> {
    return this.byId.size;
  }
}

import { describe, it, expect } from 'vitest';
import { behavioralEventInputSchema, bulkEventInputSchema, EVENT_SCHEMA_VERSION } from '../src/index.js';

const base = {
  timestamp: new Date().toISOString(),
  applicationId: 'crm-demo',
  userId: 'user-104',
  userRole: 'sales',
  sessionId: 'session-22',
  eventType: 'DATA_EXPORT',
  action: 'export',
  resource: 'customer_records',
  resourceType: 'customer',
  source: 'application',
  metadata: { recordCount: 850 },
};

describe('behavioralEventInputSchema', () => {
  it('accepts a valid event and defaults the schema version', () => {
    const parsed = behavioralEventInputSchema.parse(base);
    expect(parsed.schemaVersion).toBe(EVENT_SCHEMA_VERSION);
    expect(parsed.eventType).toBe('DATA_EXPORT');
  });

  it('rejects an unknown event type', () => {
    expect(() => behavioralEventInputSchema.parse({ ...base, eventType: 'MIND_READ' })).toThrow();
  });

  it('rejects a timestamp far in the future', () => {
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect(() => behavioralEventInputSchema.parse({ ...base, timestamp: future })).toThrow();
  });

  it('defaults metadata to an empty object', () => {
    const { metadata, ...withoutMeta } = base;
    void metadata;
    const parsed = behavioralEventInputSchema.parse(withoutMeta);
    expect(parsed.metadata).toEqual({});
  });

  it('enforces bulk size limits', () => {
    expect(() => bulkEventInputSchema.parse({ events: [] })).toThrow();
    expect(bulkEventInputSchema.parse({ events: [base] }).events).toHaveLength(1);
  });
});

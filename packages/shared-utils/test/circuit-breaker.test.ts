import { describe, it, expect } from 'vitest';
import { CircuitBreaker, CircuitOpenError } from '../src/circuit-breaker.js';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function makeBreaker() {
  return new CircuitBreaker({
    name: 'test',
    failureThreshold: 3,
    timeoutMs: 1000,
    openDurationMs: 60,
    halfOpenRecoveryAttempts: 2,
  });
}

const fail = () => Promise.reject(new Error('boom'));
const ok = () => Promise.resolve('ok');

describe('CircuitBreaker', () => {
  it('starts CLOSED and passes calls through', async () => {
    const cb = makeBreaker();
    expect(cb.snapshot.state).toBe('CLOSED');
    await expect(cb.execute(ok)).resolves.toBe('ok');
  });

  it('opens after the failure threshold of consecutive failures', async () => {
    const cb = makeBreaker();
    for (let i = 0; i < 3; i++) {
      await expect(cb.execute(fail)).rejects.toThrow('boom');
    }
    expect(cb.snapshot.state).toBe('OPEN');
  });

  it('short-circuits with a fallback while OPEN', async () => {
    const cb = makeBreaker();
    for (let i = 0; i < 3; i++) await cb.execute(fail).catch(() => undefined);
    const result = await cb.execute(ok, () => 'fallback');
    expect(result).toBe('fallback');
  });

  it('throws CircuitOpenError while OPEN when no fallback is provided', async () => {
    const cb = makeBreaker();
    for (let i = 0; i < 3; i++) await cb.execute(fail).catch(() => undefined);
    await expect(cb.execute(ok)).rejects.toBeInstanceOf(CircuitOpenError);
  });

  it('recovers CLOSED → OPEN → HALF_OPEN → CLOSED', async () => {
    const cb = makeBreaker();
    for (let i = 0; i < 3; i++) await cb.execute(fail).catch(() => undefined);
    expect(cb.snapshot.state).toBe('OPEN');

    await sleep(70); // wait out openDurationMs
    expect(cb.snapshot.state).toBe('HALF_OPEN');

    // Two successful trial calls close the circuit.
    await cb.execute(ok);
    await cb.execute(ok);
    expect(cb.snapshot.state).toBe('CLOSED');
  });

  it('re-opens if a trial call fails in HALF_OPEN', async () => {
    const cb = makeBreaker();
    for (let i = 0; i < 3; i++) await cb.execute(fail).catch(() => undefined);
    await sleep(70);
    expect(cb.snapshot.state).toBe('HALF_OPEN');
    await cb.execute(fail).catch(() => undefined);
    expect(cb.snapshot.state).toBe('OPEN');
  });
});

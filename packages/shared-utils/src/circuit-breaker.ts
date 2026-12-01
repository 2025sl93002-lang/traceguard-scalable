import type { Logger } from 'pino';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  name: string;
  /** Consecutive failures before the circuit opens. */
  failureThreshold: number;
  /** Per-call timeout in ms; a timeout counts as a failure. */
  timeoutMs: number;
  /** How long the circuit stays OPEN before allowing a trial call. */
  openDurationMs: number;
  /** Number of successful trial calls in HALF_OPEN needed to close. */
  halfOpenRecoveryAttempts: number;
  logger?: Logger;
}

export interface CircuitSnapshot {
  name: string;
  state: CircuitState;
  consecutiveFailures: number;
  halfOpenSuccesses: number;
  lastStateChange: string;
  lastError?: string;
  openedCount: number;
}

/**
 * A real circuit breaker for a synchronous dependency.
 *
 * CLOSED  → calls pass through; `failureThreshold` consecutive failures open it.
 * OPEN    → calls fail fast (fallback) until `openDurationMs` elapses, then HALF_OPEN.
 * HALF_OPEN → trial calls allowed; `halfOpenRecoveryAttempts` successes close it,
 *             any failure re-opens it.
 */
export class CircuitBreaker {
  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private halfOpenSuccesses = 0;
  private nextAttemptAt = 0;
  private lastStateChange = Date.now();
  private lastError: string | undefined;
  private openedCount = 0;

  constructor(private readonly opts: CircuitBreakerOptions) {}

  get snapshot(): CircuitSnapshot {
    this.maybeHalfOpen();
    return {
      name: this.opts.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      halfOpenSuccesses: this.halfOpenSuccesses,
      lastStateChange: new Date(this.lastStateChange).toISOString(),
      lastError: this.lastError,
      openedCount: this.openedCount,
    };
  }

  /**
   * Execute `fn` through the breaker. If the circuit is OPEN (or the trial
   * fails) and a `fallback` is provided, the fallback result is returned
   * instead of throwing.
   */
  async execute<T>(fn: () => Promise<T>, fallback?: () => Promise<T> | T): Promise<T> {
    this.maybeHalfOpen();

    if (this.state === 'OPEN') {
      this.opts.logger?.warn({ breaker: this.opts.name }, 'circuit OPEN — short-circuiting');
      if (fallback) return fallback();
      throw new CircuitOpenError(this.opts.name);
    }

    try {
      const result = await this.withTimeout(fn());
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure(err);
      if (fallback) return fallback();
      throw err;
    }
  }

  private withTimeout<T>(p: Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error(`circuit "${this.opts.name}" call timed out after ${this.opts.timeoutMs}ms`)),
        this.opts.timeoutMs,
      );
      p.then(
        (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        (e) => {
          clearTimeout(timer);
          reject(e);
        },
      );
    });
  }

  private onSuccess(): void {
    if (this.state === 'HALF_OPEN') {
      this.halfOpenSuccesses += 1;
      if (this.halfOpenSuccesses >= this.opts.halfOpenRecoveryAttempts) {
        this.transition('CLOSED');
      }
      return;
    }
    this.consecutiveFailures = 0;
  }

  private onFailure(err: unknown): void {
    this.lastError = err instanceof Error ? err.message : String(err);
    if (this.state === 'HALF_OPEN') {
      this.transition('OPEN');
      return;
    }
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.opts.failureThreshold) {
      this.transition('OPEN');
    }
  }

  private maybeHalfOpen(): void {
    if (this.state === 'OPEN' && Date.now() >= this.nextAttemptAt) {
      this.transition('HALF_OPEN');
    }
  }

  private transition(to: CircuitState): void {
    if (this.state === to) return;
    this.state = to;
    this.lastStateChange = Date.now();
    if (to === 'OPEN') {
      this.openedCount += 1;
      this.nextAttemptAt = Date.now() + this.opts.openDurationMs;
      this.halfOpenSuccesses = 0;
    } else if (to === 'HALF_OPEN') {
      this.halfOpenSuccesses = 0;
    } else if (to === 'CLOSED') {
      this.consecutiveFailures = 0;
      this.halfOpenSuccesses = 0;
    }
    this.opts.logger?.info({ breaker: this.opts.name, state: to }, 'circuit state change');
  }
}

export class CircuitOpenError extends Error {
  constructor(name: string) {
    super(`circuit "${name}" is OPEN`);
    this.name = 'CircuitOpenError';
  }
}

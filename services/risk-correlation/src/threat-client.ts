import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { loadSync } from '@grpc/proto-loader';
import * as grpc from '@grpc/grpc-js';
import { CircuitBreaker, type CircuitSnapshot } from '@traceguard/shared-utils/circuit-breaker';
import type { Logger } from '@traceguard/shared-utils';
import { config } from './config.js';

/** Verdict returned by the threat-intel gRPC service (snake_case → camelCase). */
export interface ThreatVerdict {
  onWatchlist: boolean;
  threatScore: number;
  reasons: string[];
}

export interface ThreatQuery {
  userId: string;
  userRole: string;
  applicationIds: string[];
  resources: string[];
}

const EMPTY_VERDICT: ThreatVerdict = { onWatchlist: false, threatScore: 0, reasons: [] };

// Resolve the shared proto relative to this module so it works both in local dev
// (cwd = service dir) and in the Docker image (/app/packages/proto/...).
const PROTO_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../packages/proto/threat_intel.proto',
);

interface GrpcVerdict {
  on_watchlist: boolean;
  threat_score: number;
  reasons: string[];
}

interface ThreatIntelClient extends grpc.Client {
  CheckThreat(
    query: Record<string, unknown>,
    options: grpc.CallOptions,
    callback: (err: grpc.ServiceError | null, res?: GrpcVerdict) => void,
  ): void;
}

/**
 * Synchronous gRPC client for the Python threat-intel service, wrapped in a
 * circuit breaker. If threat-intel is slow or down, the breaker opens and
 * `checkThreat` returns an empty verdict so risk scoring degrades gracefully
 * rather than blocking — threat enrichment is additive, never on the critical
 * path.
 */
export class ThreatIntelGateway {
  private readonly client: ThreatIntelClient;
  private readonly breaker: CircuitBreaker;

  constructor(private readonly logger: Logger) {
    const def = loadSync(PROTO_PATH, {
      keepCase: true,
      longs: Number,
      enums: String,
      defaults: true,
      oneofs: true,
    });
    const pkg = grpc.loadPackageDefinition(def) as unknown as {
      traceguard: { threat: { v1: { ThreatIntel: new (addr: string, creds: grpc.ChannelCredentials) => ThreatIntelClient } } };
    };
    this.client = new pkg.traceguard.threat.v1.ThreatIntel(
      config.threatIntelAddr,
      grpc.credentials.createInsecure(),
    );
    this.breaker = new CircuitBreaker({
      name: 'risk->threat-intel',
      ...config.threatBreaker,
      logger,
    });
    logger.info({ addr: config.threatIntelAddr }, 'threat-intel gRPC client ready');
  }

  async checkThreat(query: ThreatQuery): Promise<ThreatVerdict> {
    return this.breaker.execute<ThreatVerdict>(
      () => this.call(query),
      () => EMPTY_VERDICT,
    );
  }

  /** Live circuit-breaker state for the /system dashboard. */
  snapshot(): CircuitSnapshot {
    return this.breaker.snapshot;
  }

  private call(query: ThreatQuery): Promise<ThreatVerdict> {
    const deadline = new Date(Date.now() + config.threatBreaker.timeoutMs);
    return new Promise<ThreatVerdict>((resolve, reject) => {
      this.client.CheckThreat(
        {
          user_id: query.userId,
          user_role: query.userRole,
          application_ids: query.applicationIds,
          resources: query.resources,
        },
        { deadline },
        (err, res) => {
          if (err || !res) {
            reject(err ?? new Error('empty threat-intel response'));
            return;
          }
          resolve({
            onWatchlist: Boolean(res.on_watchlist),
            threatScore: Number(res.threat_score ?? 0),
            reasons: res.reasons ?? [],
          });
        },
      );
    });
  }

  close(): void {
    this.client.close();
  }
}

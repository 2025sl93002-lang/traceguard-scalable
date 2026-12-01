'use client';

/**
 * TraceGuard Event SDK (Demo Workspace client helper).
 *
 * A tiny reusable client that any in-browser demo surface uses to emit a
 * behavioral event. It never holds the ingestion API key — it posts to the
 * gateway's /api/gateway/workspace route, which enforces permissions and
 * forwards the canonical event to the Event Ingestion service server-side.
 */
export interface WorkspaceActionResult {
  ok: boolean;
  granted?: boolean;
  eventType?: string;
  message: string;
  requiredPermission?: string;
}

export class TraceGuardClient {
  private readonly sessionId: string;

  constructor(
    private userId: string,
    sessionId?: string,
    private readonly endpoint = '/api/gateway/workspace',
  ) {
    this.sessionId = sessionId ?? (crypto.randomUUID?.() ?? `sess-${Date.now()}`);
  }

  get session(): string {
    return this.sessionId;
  }

  setUser(userId: string): void {
    this.userId = userId;
  }

  /** Emit an action; resolves with the server's permission verdict. */
  async emit(action: string, resourceId?: string): Promise<WorkspaceActionResult> {
    const res = await fetch(this.endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ userId: this.userId, sessionId: this.sessionId, action, resourceId }),
    });
    return (await res.json()) as WorkspaceActionResult;
  }
}

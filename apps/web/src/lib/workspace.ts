import 'server-only';
import { randomUUID } from 'node:crypto';
import { serviceFetch } from './gateway';

/**
 * Demo Workspace domain model (server-side). This is a demo *target* app inside
 * the TraceGuard frontend — NOT a backend microservice. Every action here is
 * enforced for permissions and emitted as a canonical behavioral event into the
 * existing Event Ingestion API, which carries it through RabbitMQ and the four
 * services exactly like any real integration.
 */
const INGESTION_API_KEY = process.env.INGESTION_API_KEY ?? 'demo-key-crm';
export const WORKSPACE_APP_ID = 'demo-workspace';

export interface DemoUser {
  id: string;
  name: string;
  role: 'developer' | 'analyst' | 'admin';
  permissions: string[];
  note?: string;
}

export const DEMO_USERS: DemoUser[] = [
  { id: 'demo-alice', name: 'Alice', role: 'developer', permissions: ['repo'] },
  { id: 'demo-bob', name: 'Bob', role: 'analyst', permissions: ['data', 'finance'] },
  { id: 'demo-charlie', name: 'Charlie', role: 'admin', permissions: ['repo', 'data', 'finance', 'hr', 'admin'] },
  { id: 'demo-compromised', name: 'Compromised account', role: 'developer', permissions: ['repo'], note: 'Synthetic identity for attack simulation (demo only).' },
];

export interface Resource {
  id: string;
  label: string;
  resourceType: string;
  perm: string;
  sensitive?: boolean;
}

export const RESOURCES: Resource[] = [
  { id: 'source_code', label: 'Source Code', resourceType: 'repo', perm: 'repo' },
  { id: 'customer_records', label: 'Customer Records', resourceType: 'data', perm: 'data', sensitive: true },
  { id: 'financial_reports', label: 'Financial Reports', resourceType: 'finance', perm: 'finance', sensitive: true },
  { id: 'employee_data', label: 'Employee Data', resourceType: 'hr', perm: 'hr', sensitive: true },
  { id: 'admin_settings', label: 'Admin Settings', resourceType: 'config', perm: 'admin' },
];

export function findUser(userId: string): DemoUser | undefined {
  return DEMO_USERS.find((u) => u.id === userId);
}

interface CanonicalEvent {
  timestamp: string;
  applicationId: string;
  userId: string;
  userRole: string;
  sessionId: string;
  eventType: string;
  action: string;
  resource: string;
  resourceType: string;
  source: string;
  metadata: Record<string, unknown>;
}

function ev(u: DemoUser, sessionId: string, eventType: string, action: string, resource: string, resourceType: string, metadata: Record<string, unknown> = {}): CanonicalEvent {
  return {
    timestamp: new Date().toISOString(),
    applicationId: WORKSPACE_APP_ID,
    userId: u.id,
    userRole: u.role,
    sessionId,
    eventType,
    action,
    resource,
    resourceType,
    source: 'sdk',
    metadata: { ...metadata, scenario: metadata.scenario ?? 'interactive' },
  };
}

async function emit(events: CanonicalEvent[]): Promise<number> {
  const res = await serviceFetch<{ accepted: number }>('ingestion', '/api/v1/events/bulk', {
    method: 'POST',
    headers: { 'x-api-key': INGESTION_API_KEY },
    body: JSON.stringify({ events }),
  });
  return res.accepted;
}

export interface ActionRequest {
  userId: string;
  sessionId: string;
  action: 'login' | 'logout' | 'open' | 'download' | 'export' | 'modify' | 'create' | 'admin' | 'role_change' | 'permission_change';
  resourceId?: string;
}

export interface ActionResult {
  ok: boolean;
  granted?: boolean;
  eventType?: string;
  message: string;
  requiredPermission?: string;
}

/** Enforce permissions and emit the matching canonical event(s). */
export async function recordAction(req: ActionRequest): Promise<ActionResult> {
  const u = findUser(req.userId);
  if (!u) return { ok: false, message: 'Unknown demo user' };

  // Session-level actions (no resource).
  if (req.action === 'login') {
    await emit([ev(u, req.sessionId, 'LOGIN', 'login', 'auth', 'session')]);
    return { ok: true, eventType: 'LOGIN', message: `${u.name} signed in` };
  }
  if (req.action === 'logout') {
    await emit([ev(u, req.sessionId, 'LOGOUT', 'logout', 'auth', 'session')]);
    return { ok: true, eventType: 'LOGOUT', message: `${u.name} signed out` };
  }
  if (req.action === 'role_change') {
    await emit([ev(u, req.sessionId, 'ROLE_CHANGE', 'change', 'own_role', 'role', { from: u.role, to: 'admin' })]);
    return { ok: true, eventType: 'ROLE_CHANGE', message: 'Role change requested' };
  }
  if (req.action === 'permission_change') {
    await emit([ev(u, req.sessionId, 'PERMISSION_CHANGE', 'grant', 'elevated_access', 'permission', {})]);
    return { ok: true, eventType: 'PERMISSION_CHANGE', message: 'Permission change requested' };
  }

  // Resource-scoped actions — permission enforced.
  const resource = RESOURCES.find((r) => r.id === req.resourceId);
  if (!resource) return { ok: false, message: 'Unknown resource' };
  const allowed = u.permissions.includes(resource.perm);

  if (!allowed) {
    await emit([
      ev(u, req.sessionId, req.action === 'admin' ? 'ADMIN_ACCESS' : 'RESOURCE_ACCESS', 'denied', resource.id, resource.resourceType, {
        authorized: false,
        requiredPermission: resource.perm,
        userPermissions: u.permissions,
      }),
    ]);
    return { ok: true, granted: false, eventType: 'RESOURCE_ACCESS', requiredPermission: resource.perm, message: `Access denied to ${resource.label}` };
  }

  const map: Record<string, { type: string; action: string; meta?: Record<string, unknown> }> = {
    open: { type: 'RESOURCE_ACCESS', action: 'read', meta: { recordCount: 1 } },
    download: { type: 'FILE_DOWNLOAD', action: 'download', meta: { recordCount: 1200 } },
    export: { type: 'DATA_EXPORT', action: 'export_records', meta: { recordCount: 5000 } },
    modify: { type: 'RESOURCE_MODIFICATION', action: 'update', meta: { recordCount: 1 } },
    create: { type: 'RESOURCE_MODIFICATION', action: 'create', meta: { recordCount: 1 } },
    admin: { type: 'ADMIN_ACCESS', action: 'read', meta: {} },
  };
  const m = map[req.action] ?? map.open;
  await emit([ev(u, req.sessionId, m.type, m.action, resource.id, resource.resourceType, { authorized: true, ...m.meta })]);
  return { ok: true, granted: true, eventType: m.type, message: `${m.action} ${resource.label}` };
}

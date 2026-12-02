'use client';

/**
 * Live network topology for the /system page. Renders the real service graph as
 * an SVG, animates traffic flowing along each edge, and turns a node (and its
 * edges) red the moment its health goes down. Driven entirely by the existing
 * /api/gateway/health payload — service statuses + circuit-breaker states.
 */

import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { cn } from '@/lib/ui';

export type NodeStatus = 'ok' | 'degraded' | 'down' | 'source';

export interface TopoHealth {
  services: { name: string; status: 'ok' | 'degraded' | 'down'; detail?: unknown }[];
  breakers: { name: string; state: string }[];
}

interface Node {
  id: string;
  label: string;
  sub: string;
  x: number;
  y: number;
  kind: 'app' | 'service' | 'broker' | 'db' | 'grpc';
}

interface Edge {
  from: string;
  to: string;
  label: string;
  /** Transport, drives the edge colour family. */
  transport: 'rest' | 'amqp' | 'grpc' | 'sql';
  /** When true the edge is considered broken (dependency down) → red, no flow. */
  brokenBy?: (status: Record<string, NodeStatus>) => boolean;
  dir?: 'both';
}

// ----------------------------------------------------------------- layout
const W = 1180;
const H = 560;

const NODES: Node[] = [
  { id: 'acme', label: 'Acme Portal', sub: 'monitored app', x: 60, y: 90, kind: 'app' },
  { id: 'ingestion', label: 'Event Ingestion', sub: ':4001', x: 300, y: 90, kind: 'service' },
  { id: 'analytics', label: 'Behavior Analytics', sub: ':4002', x: 540, y: 90, kind: 'service' },
  { id: 'risk', label: 'Risk Correlation', sub: ':4003', x: 790, y: 90, kind: 'service' },
  { id: 'alerts', label: 'Alert Investigation', sub: ':4004', x: 790, y: 300, kind: 'service' },
  { id: 'web', label: 'Web / Dashboard', sub: ':3000 BFF', x: 540, y: 300, kind: 'service' },
  { id: 'rabbitmq', label: 'RabbitMQ', sub: 'topic exchange', x: 540, y: 460, kind: 'broker' },
  { id: 'threat', label: 'threat-intel', sub: 'Python · gRPC :50051', x: 790, y: 460, kind: 'grpc' },
  { id: 'ingestion-db', label: 'ingestion-db', sub: 'postgres', x: 300, y: 215, kind: 'db' },
  { id: 'analytics-db', label: 'analytics-db', sub: 'postgres', x: 540, y: 190, kind: 'db' },
  { id: 'risk-db', label: 'risk-db', sub: 'postgres', x: 1010, y: 190, kind: 'db' },
  { id: 'alerts-db', label: 'alerts-db', sub: 'postgres', x: 1010, y: 300, kind: 'db' },
];

const EDGES: Edge[] = [
  { from: 'acme', to: 'ingestion', label: 'POST /events', transport: 'rest' },
  { from: 'ingestion', to: 'analytics', label: 'event.ingested', transport: 'amqp' },
  { from: 'analytics', to: 'risk', label: 'anomaly.detected', transport: 'amqp' },
  { from: 'risk', to: 'alerts', label: 'risk.evaluated', transport: 'amqp' },
  {
    from: 'risk',
    to: 'threat',
    label: 'CheckThreat (gRPC)',
    transport: 'grpc',
    dir: 'both',
    brokenBy: (s) => s.threat === 'down',
  },
  {
    from: 'web',
    to: 'alerts',
    label: 'REST · breaker',
    transport: 'rest',
    brokenBy: (s) => s.alerts === 'down',
  },
  { from: 'ingestion', to: 'ingestion-db', label: '', transport: 'sql' },
  { from: 'analytics', to: 'analytics-db', label: '', transport: 'sql' },
  { from: 'risk', to: 'risk-db', label: '', transport: 'sql' },
  { from: 'alerts', to: 'alerts-db', label: '', transport: 'sql' },
  { from: 'ingestion', to: 'rabbitmq', label: '', transport: 'amqp' },
  { from: 'analytics', to: 'rabbitmq', label: '', transport: 'amqp' },
  { from: 'risk', to: 'rabbitmq', label: '', transport: 'amqp' },
  { from: 'alerts', to: 'rabbitmq', label: '', transport: 'amqp' },
];

const NODE_W = 148;
const NODE_H = 52;

const TRANSPORT_COLOR: Record<Edge['transport'], string> = {
  rest: '#38bdf8', // sky
  amqp: '#a78bfa', // violet
  grpc: '#f59e0b', // amber
  sql: '#475569', // slate
};

const STATUS_COLOR: Record<NodeStatus, { stroke: string; fill: string; glow: string; text: string }> = {
  ok: { stroke: '#34d399', fill: 'rgba(16,185,129,0.10)', glow: 'rgba(16,185,129,0.45)', text: '#6ee7b7' },
  degraded: { stroke: '#fbbf24', fill: 'rgba(245,158,11,0.10)', glow: 'rgba(245,158,11,0.45)', text: '#fcd34d' },
  down: { stroke: '#f43f5e', fill: 'rgba(244,63,94,0.12)', glow: 'rgba(244,63,94,0.55)', text: '#fb7185' },
  source: { stroke: '#64748b', fill: 'rgba(100,116,139,0.10)', glow: 'rgba(100,116,139,0.0)', text: '#cbd5e1' },
};

function center(n: { x: number; y: number }) {
  return { cx: n.x + NODE_W / 2, cy: n.y + NODE_H / 2 };
}

/** Derive a per-node status map from the gateway health payload. */
export function deriveStatus(h: TopoHealth | null): Record<string, NodeStatus> {
  const map: Record<string, NodeStatus> = {
    acme: 'source',
    web: 'ok',
    ingestion: 'down',
    analytics: 'down',
    risk: 'down',
    alerts: 'down',
    threat: 'ok',
    rabbitmq: 'down',
    'ingestion-db': 'down',
    'analytics-db': 'down',
    'risk-db': 'down',
    'alerts-db': 'down',
  };
  if (!h) return map;

  const byName: Record<string, string> = {
    'event-ingestion': 'ingestion',
    ingestion: 'ingestion',
    'behavior-analytics': 'analytics',
    analytics: 'analytics',
    'risk-correlation': 'risk',
    risk: 'risk',
    'alert-investigation': 'alerts',
    alerts: 'alerts',
  };
  const dbOf: Record<string, string> = {
    ingestion: 'ingestion-db',
    analytics: 'analytics-db',
    risk: 'risk-db',
    alerts: 'alerts-db',
  };

  let rabbitAnyOk = false;
  let rabbitSeen = false;

  for (const svc of h.services) {
    const id = byName[svc.name] ?? svc.name;
    map[id] = svc.status;

    const checks = ((svc.detail as { checks?: { name: string; ok: boolean }[] } | undefined)?.checks) ?? [];
    const pg = checks.find((c) => c.name === 'postgres');
    const rabbit = checks.find((c) => c.name === 'rabbitmq');
    if (dbOf[id]) map[dbOf[id]] = svc.status === 'down' ? 'down' : pg ? (pg.ok ? 'ok' : 'down') : svc.status;
    if (rabbit) {
      rabbitSeen = true;
      if (rabbit.ok) rabbitAnyOk = true;
    }
  }
  map.rabbitmq = rabbitSeen ? (rabbitAnyOk ? 'ok' : 'down') : 'ok';

  // threat-intel: inferred from the risk->threat-intel circuit breaker.
  const tb = h.breakers.find((b) => b.name === 'risk->threat-intel');
  if (tb) map.threat = tb.state === 'OPEN' ? 'down' : tb.state === 'HALF_OPEN' ? 'degraded' : 'ok';

  return map;
}

/** Anchor the edge on the sides of the node boxes nearest to each other. */
function anchor(from: { x: number; y: number }, to: { x: number; y: number }) {
  const a = center(from);
  const b = center(to);
  const dx = b.cx - a.cx;
  const dy = b.cy - a.cy;
  const horiz = Math.abs(dx) >= Math.abs(dy);
  const p1 = { x: a.cx, y: a.cy };
  const p2 = { x: b.cx, y: b.cy };
  if (horiz) {
    p1.x = a.cx + Math.sign(dx) * (NODE_W / 2);
    p2.x = b.cx - Math.sign(dx) * (NODE_W / 2);
  } else {
    p1.y = a.cy + Math.sign(dy) * (NODE_H / 2);
    p2.y = b.cy - Math.sign(dy) * (NODE_H / 2);
  }
  return { p1, p2 };
}

type Pos = Record<string, { x: number; y: number }>;
const INITIAL_POS: Pos = Object.fromEntries(NODES.map((n) => [n.id, { x: n.x, y: n.y }]));

export function Topology({ health }: { health: TopoHealth | null }) {
  const status = deriveStatus(health);
  const svgRef = useRef<SVGSVGElement>(null);
  const [pos, setPos] = useState<Pos>(() => ({ ...INITIAL_POS }));
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);

  /** Map a pointer event to SVG-viewBox coordinates. */
  function toSvg(clientX: number, clientY: number) {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }

  function onNodePointerDown(e: ReactPointerEvent<SVGGElement>, id: string) {
    e.preventDefault();
    const { x, y } = toSvg(e.clientX, e.clientY);
    const cur = pos[id];
    drag.current = { id, dx: x - cur.x, dy: y - cur.y };
    setDraggingId(id);
    (e.currentTarget as SVGGElement).setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: ReactPointerEvent<SVGGElement>) {
    if (!drag.current) return;
    const { x, y } = toSvg(e.clientX, e.clientY);
    const { id, dx, dy } = drag.current;
    const nx = Math.max(0, Math.min(W - NODE_W, x - dx));
    const ny = Math.max(0, Math.min(H - NODE_H, y - dy));
    setPos((p) => ({ ...p, [id]: { x: nx, y: ny } }));
  }

  function endDrag() {
    drag.current = null;
    setDraggingId(null);
  }

  return (
    <div className="relative w-full overflow-x-auto">
      <button
        onClick={() => setPos({ ...INITIAL_POS })}
        className="absolute right-2 top-2 z-10 rounded-md border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800"
      >
        Reset layout
      </button>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full min-w-[820px] touch-none select-none"
        role="img"
        aria-label="Live service topology (drag nodes to rearrange)"
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="currentColor" />
          </marker>
        </defs>

        {/* edges */}
        {EDGES.map((e) => {
          const from = pos[e.from];
          const to = pos[e.to];
          const { p1, p2 } = anchor(from, to);
          const broken = e.brokenBy?.(status) || status[e.from] === 'down' || status[e.to] === 'down';
          const color = broken ? '#f43f5e' : TRANSPORT_COLOR[e.transport];
          const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
          const key = `${e.from}-${e.to}`;
          return (
            <g key={key} style={{ color }}>
              {/* base line */}
              <line
                x1={p1.x}
                y1={p1.y}
                x2={p2.x}
                y2={p2.y}
                stroke={color}
                strokeWidth={1.5}
                strokeOpacity={broken ? 0.9 : 0.35}
                strokeDasharray={broken ? '5 5' : undefined}
                markerEnd="url(#arrow)"
                markerStart={e.dir === 'both' ? 'url(#arrow)' : undefined}
              />
              {/* animated flow pulse (hidden when broken) */}
              {!broken && (
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke={color}
                  strokeWidth={2.5}
                  strokeLinecap="round"
                  strokeDasharray="2 18"
                  className="tg-flow"
                />
              )}
              {e.label && (
                <text
                  x={mid.x}
                  y={mid.y - 6}
                  textAnchor="middle"
                  className="fill-slate-400"
                  style={{ fontSize: 10, fontFamily: 'ui-monospace, monospace' }}
                >
                  {e.label}
                </text>
              )}
            </g>
          );
        })}

        {/* nodes */}
        {NODES.map((n) => {
          const p = pos[n.id];
          const st = status[n.id] ?? 'ok';
          const c = STATUS_COLOR[st];
          const down = st === 'down';
          const isDragging = draggingId === n.id;
          return (
            <g
              key={n.id}
              transform={`translate(${p.x} ${p.y})`}
              onPointerDown={(e) => onNodePointerDown(e, n.id)}
              style={{ cursor: isDragging ? 'grabbing' : 'grab' }}
            >
              <rect
                width={NODE_W}
                height={NODE_H}
                rx={10}
                fill={c.fill}
                stroke={c.stroke}
                strokeWidth={down ? 2 : 1.3}
                style={{ filter: `drop-shadow(0 0 ${down ? 10 : 5}px ${c.glow})` }}
                className={down ? 'tg-alarm' : undefined}
              />
              {/* status dot */}
              <circle
                cx={14}
                cy={NODE_H / 2}
                r={4}
                fill={c.stroke}
                className={st === 'ok' || st === 'degraded' ? 'tg-pulse' : undefined}
              />
              <text x={26} y={22} style={{ fontSize: 12, fontWeight: 600 }} fill="#e2e8f0">
                {n.label}
              </text>
              <text x={26} y={38} style={{ fontSize: 10 }} fill={c.text}>
                {down ? 'DOWN' : n.sub}
              </text>
            </g>
          );
        })}
      </svg>

      <style jsx>{`
        .tg-flow {
          animation: tg-dash 1.1s linear infinite;
        }
        @keyframes tg-dash {
          to {
            stroke-dashoffset: -20;
          }
        }
        .tg-pulse {
          animation: tg-pulse 1.8s ease-in-out infinite;
        }
        @keyframes tg-pulse {
          0%,
          100% {
            opacity: 1;
          }
          50% {
            opacity: 0.35;
          }
        }
        .tg-alarm {
          animation: tg-alarm 1s ease-in-out infinite;
        }
        @keyframes tg-alarm {
          0%,
          100% {
            opacity: 1;
          }
          50% {
            opacity: 0.55;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .tg-flow,
          .tg-pulse,
          .tg-alarm {
            animation: none;
          }
        }
      `}</style>
    </div>
  );
}

/** Small legend row. */
export function TopologyLegend() {
  const items: { label: string; color: string }[] = [
    { label: 'REST', color: TRANSPORT_COLOR.rest },
    { label: 'RabbitMQ', color: TRANSPORT_COLOR.amqp },
    { label: 'gRPC', color: TRANSPORT_COLOR.grpc },
    { label: 'SQL', color: TRANSPORT_COLOR.sql },
  ];
  return (
    <div className="flex flex-wrap items-center gap-4 border-t border-slate-800/60 px-5 py-3 text-[11px] text-slate-400">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-5 rounded" style={{ background: i.color }} /> {i.label}
        </span>
      ))}
      <span className={cn('ml-auto inline-flex items-center gap-1.5')}>
        <span className="h-2 w-2 rounded-full bg-rose-500" /> node down → edges turn red, flow stops
      </span>
    </div>
  );
}

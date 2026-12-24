/**
 * Board (whiteboard) model: node/edge shapes, Mermaid flowchart import, and the saved JSON format.
 * Pure functions, no React: the canvas (components/board/WhiteboardCanvas.tsx) and tests share them.
 */
import { officeStore } from '@/lib/office/store';

export type BoardNodeKind = 'note' | 'text' | 'shape' | 'kpi' | 'draw';
export const NOTE_COLORS = ['yellow', 'pink', 'blue', 'green', 'purple'] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const BOARD_SHAPES = ['rect', 'rounded', 'pill', 'diamond', 'circle', 'triangle', 'parallelogram', 'database', 'cloud'] as const;
export type BoardShape = (typeof BOARD_SHAPES)[number];

export interface BoardNodeData extends Record<string, unknown> {
  text: string;
  /** KPI cards: the metric's name above its value (text). */
  label?: string;
  color?: NoteColor;
  shape?: BoardShape;
  /** Freehand draw nodes: SVG path string relative to node bounds, plus stroke colour. */
  path?: string;
  stroke?: string;
  viewBox?: string;
}

export interface BoardNode {
  id: string;
  type: BoardNodeKind;
  position: { x: number; y: number };
  style?: { width?: number; height?: number };
  data: BoardNodeData;
}

export interface BoardEdge {
  id: string;
  source: string;
  target: string;
  label?: string;
  dashed?: boolean;
}

export interface BoardDoc {
  version: 1;
  nodes: BoardNode[];
  edges: BoardEdge[];
}

export const BOARD_STORAGE_KEY = 'aicser.board.v1';
const KINDS: BoardNodeKind[] = ['note', 'text', 'shape', 'kpi', 'draw'];
const MAX_ITEMS = 2000;
const MAX_TEXT = 5000;

export const emptyBoard = (): BoardDoc => ({ version: 1, nodes: [], edges: [] });

export const boardStore = officeStore<BoardDoc & Record<string, unknown>>(
  'board',
  (raw) => (parseBoard(raw) ?? emptyBoard()) as BoardDoc & Record<string, unknown>,
  'board',
);

const str = (v: unknown, max = MAX_TEXT): string => (typeof v === 'string' ? v.slice(0, max) : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

/** Read a saved or imported board; anything malformed is dropped rather than trusted. */
export function parseBoard(raw: unknown): BoardDoc | null {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== 'object') return null;
  const obj = value as { version?: unknown; nodes?: unknown; edges?: unknown };
  if (obj.version !== 1 || !Array.isArray(obj.nodes) || !Array.isArray(obj.edges)) return null;
  const nodes: BoardNode[] = [];
  const ids = new Set<string>();
  for (const n of obj.nodes.slice(0, MAX_ITEMS)) {
    if (!n || typeof n !== 'object') continue;
    const r = n as Record<string, unknown>;
    const id = str(r.id, 200);
    const type = r.type as BoardNodeKind;
    if (!id || ids.has(id) || !KINDS.includes(type)) continue;
    const pos = (r.position ?? {}) as Record<string, unknown>;
    const st = (r.style ?? {}) as Record<string, unknown>;
    const d = (r.data ?? {}) as Record<string, unknown>;
    const data: BoardNodeData = { text: str(d.text) };
    if (typeof d.label === 'string') data.label = str(d.label, 200);
    if (NOTE_COLORS.includes(d.color as NoteColor)) data.color = d.color as NoteColor;
    if (BOARD_SHAPES.includes(d.shape as BoardShape)) data.shape = d.shape as BoardShape;
    if (typeof d.path === 'string') data.path = str(d.path, 20000);
    if (typeof d.stroke === 'string') data.stroke = str(d.stroke, 40);
    if (typeof d.viewBox === 'string') data.viewBox = str(d.viewBox, 60);
    const width = typeof st.width === 'number' && Number.isFinite(st.width) && st.width >= 40 ? st.width : undefined;
    const height = typeof st.height === 'number' && Number.isFinite(st.height) && st.height >= 24 ? st.height : undefined;
    ids.add(id);
    nodes.push({
      id, type, position: { x: num(pos.x), y: num(pos.y) },
      ...(width || height ? { style: { ...(width ? { width } : {}), ...(height ? { height } : {}) } } : {}),
      data,
    });
  }
  const edges: BoardEdge[] = [];
  for (const e of obj.edges.slice(0, MAX_ITEMS)) {
    if (!e || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    const source = str(r.source, 200);
    const target = str(r.target, 200);
    if (!ids.has(source) || !ids.has(target)) continue;
    const edge: BoardEdge = { id: str(r.id, 200) || `e-${source}-${target}-${edges.length}`, source, target };
    if (typeof r.label === 'string' && r.label) edge.label = str(r.label, 200);
    if (r.dashed === true) edge.dashed = true;
    edges.push(edge);
  }
  return { version: 1, nodes, edges };
}

/** The words on the board, top-left first: context for Ask. */
export function boardText(doc: BoardDoc, max = 4000): string {
  const lines = [...doc.nodes]
    .sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x)
    .map((n) => (n.type === 'kpi' ? `${n.data.label ?? ''}: ${n.data.text}` : n.data.text).trim())
    .filter(Boolean)
    .map((t) => `- ${t.replace(/\s+/g, ' ')}`);
  const out = lines.join('\n');
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

/* ── Mermaid flowchart import ─────────────────────────────────────────── */

const ARROW = /\s*(-->|---|-\.->|-\.-|==>|===)\s*(?:\|([^|]*)\|\s*)?/;
const NODE = /^([A-Za-z0-9_]+)\s*(?:\(\((.*)\)\)|\[(.*)\]|\((.*)\)|\{(.*)\})?$/;

interface ParsedNode {
  key: string;
  text?: string;
  shape?: BoardNodeData['shape'];
}

function parseNodeToken(token: string): ParsedNode | null {
  const m = token.trim().match(NODE);
  if (!m) return null;
  const [, key, circle, rect, rounded, diamond] = m;
  if (circle !== undefined) return { key, text: circle, shape: 'circle' };
  if (rect !== undefined) return { key, text: rect, shape: 'rect' };
  if (rounded !== undefined) return { key, text: rounded, shape: 'rounded' };
  if (diamond !== undefined) return { key, text: diamond, shape: 'diamond' };
  return { key };
}

const unquote = (s: string) => s.trim().replace(/^"(.*)"$/, '$1');

/**
 * A Mermaid `flowchart` / `graph` (the subset people paste: `A[Start] --> B{Ok?} -->|yes| C`) as board shapes and
 * connectors, laid out in layers from the roots. Ids are prefixed so repeated imports don't collide.
 */
export function parseMermaidFlowchart(
  source: string,
  opts: { prefix?: string; origin?: { x: number; y: number } } = {},
): { nodes: BoardNode[]; edges: BoardEdge[] } {
  const prefix = opts.prefix ?? `m${Date.now().toString(36)}`;
  const origin = opts.origin ?? { x: 0, y: 0 };
  let horizontal = false;
  const found = new Map<string, ParsedNode>();
  const links: Array<{ from: string; to: string; label?: string; dashed: boolean }> = [];

  const remember = (p: ParsedNode) => {
    const prev = found.get(p.key);
    if (!prev || (p.text !== undefined && prev.text === undefined)) found.set(p.key, { ...prev, ...p });
  };

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.replace(/%%.*$/, '').trim().replace(/;$/, '');
    if (!line) continue;
    const header = line.match(/^(?:flowchart|graph)\s*(TB|TD|BT|LR|RL)?\s*$/i);
    if (header) {
      horizontal = /LR|RL/i.test(header[1] ?? '');
      continue;
    }
    if (/^(subgraph|end|classDef|class|style|linkStyle|click)\b/i.test(line)) continue;
    const parts = line.split(ARROW);
    // split with 2 capture groups: [node, arrow, label, node, arrow, label, node, ...]
    let prev: ParsedNode | null = null;
    for (let i = 0; i < parts.length; i += 3) {
      const node = parseNodeToken(parts[i] ?? '');
      if (!node) {
        prev = null;
        continue;
      }
      remember(node);
      if (prev && i >= 3) {
        const arrow = parts[i - 2] ?? '-->';
        const label = parts[i - 1];
        links.push({ from: prev.key, to: node.key, label: label ? unquote(label) : undefined, dashed: arrow.includes('.') });
      }
      prev = node;
    }
  }

  // Layers: longest distance from a root (nodes nothing points to); cycles fall back to layer 0.
  const depth = new Map<string, number>();
  const incoming = new Set(links.map((l) => l.to));
  const queue = [...found.keys()].filter((k) => !incoming.has(k));
  if (!queue.length && found.size) queue.push([...found.keys()][0]);
  queue.forEach((k) => depth.set(k, 0));
  for (let guard = 0; queue.length && guard < 10000; guard += 1) {
    const k = queue.shift()!;
    const d = depth.get(k) ?? 0;
    for (const l of links) {
      if (l.from !== k) continue;
      if ((depth.get(l.to) ?? -1) < d + 1 && d + 1 < found.size) {
        depth.set(l.to, d + 1);
        queue.push(l.to);
      }
    }
  }
  const perLayer = new Map<number, number>();
  const nodes: BoardNode[] = [...found.values()].map((p) => {
    const layer = depth.get(p.key) ?? 0;
    const slot = perLayer.get(layer) ?? 0;
    perLayer.set(layer, slot + 1);
    const along = layer * (horizontal ? 240 : 140);
    const across = slot * (horizontal ? 120 : 220);
    return {
      id: `${prefix}-${p.key}`,
      type: 'shape',
      position: { x: origin.x + (horizontal ? along : across), y: origin.y + (horizontal ? across : along) },
      data: { text: unquote(p.text ?? p.key), shape: p.shape ?? 'rect' },
    };
  });
  const edges: BoardEdge[] = links.map((l, i) => ({
    id: `${prefix}-e${i}`,
    source: `${prefix}-${l.from}`,
    target: `${prefix}-${l.to}`,
    ...(l.label ? { label: l.label } : {}),
    ...(l.dashed ? { dashed: true } : {}),
  }));
  return { nodes, edges };
}

/* ── AutoDraw stroke recognition & SVG export ─────────────────────────── */

export type Point2D = [number, number];

/** Classify a closed hand-drawn stroke into a clean vector shape (AutoDraw-style), or null to keep freehand. */
export function recognizeStrokeShape(points: Point2D[]): BoardShape | null {
  if (points.length < 8) return null;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let pathLen = 0;
  for (let i = 0; i < points.length; i++) {
    const [x, y] = points[i];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (i > 0) pathLen += Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
  }
  const w = maxX - minX;
  const h = maxY - minY;
  if (w < 24 || h < 24 || pathLen < 60) return null;
  const diag = Math.hypot(w, h);
  const startEndDist = Math.hypot(points[0][0] - points[points.length - 1][0], points[0][1] - points[points.length - 1][1]);
  // Must be roughly closed to auto-snap to a geometric shape.
  if (startEndDist > diag * 0.35) return null;

  // Compare perimeter against bounding box & ellipse perimeters.
  const rectPerim = 2 * (w + h);
  const a = w / 2, b = h / 2;
  const ellipsePerim = Math.PI * (3 * (a + b) - Math.sqrt((3 * a + b) * (a + 3 * b)));
  // Check how many points stay near the bounding-box edges vs corners.
  const cx = minX + a, cy = minY + b;
  const radii = points.map(([x, y]) => Math.hypot((x - cx) / Math.max(1, a), (y - cy) / Math.max(1, b)));
  const meanR = radii.reduce((s, r) => s + r, 0) / radii.length;
  const stdR = Math.sqrt(radii.reduce((s, r) => s + (r - meanR) ** 2, 0) / radii.length);

  if (stdR < 0.14 && Math.abs(pathLen - ellipsePerim) < rectPerim * 0.25) {
    return Math.abs(w - h) <= Math.max(w, h) * 0.3 ? 'circle' : 'pill';
  }
  if (Math.abs(pathLen - rectPerim) < rectPerim * 0.28) {
    return 'rect';
  }
  if (pathLen < rectPerim * 0.92 && points[0][1] > cy && points[Math.floor(points.length / 2)][1] < cy) {
    return 'triangle';
  }
  return null;
}

const escXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const NOTE_SVG_FILL: Record<NoteColor, string> = {
  yellow: '#fef3c7',
  pink: '#fce7f3',
  blue: '#e0f2fe',
  green: '#d1fae5',
  purple: '#ede9fe',
};

/** Render the entire board (nodes, freehand strokes, connectors) as a clean standalone SVG document. */
export function boardToSvg(doc: BoardDoc): string {
  if (!doc.nodes.length) {
    return '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"></svg>';
  }
  const boxes = new Map<string, { x: number; y: number; w: number; h: number }>();
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of doc.nodes) {
    const w = n.style?.width ?? (n.type === 'shape' && n.data.shape === 'circle' ? 112 : 176);
    const h = n.style?.height ?? (n.type === 'note' || (n.type === 'shape' && n.data.shape === 'circle') ? 112 : 64);
    boxes.set(n.id, { x: n.position.x, y: n.position.y, w, h });
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + w);
    maxY = Math.max(maxY, n.position.y + h);
  }
  const pad = 32;
  const vx = minX - pad, vy = minY - pad, vw = Math.max(200, maxX - minX + pad * 2), vh = Math.max(150, maxY - minY + pad * 2);
  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(vw)}" height="${Math.round(vh)}" viewBox="${vx} ${vy} ${vw} ${vh}">`,
    '<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#64748b"/></marker></defs>',
    `<rect x="${vx}" y="${vy}" width="${vw}" height="${vh}" fill="#ffffff"/>`,
  ];
  for (const e of doc.edges) {
    const a = boxes.get(e.source);
    const b = boxes.get(e.target);
    if (!a || !b) continue;
    const x1 = a.x + a.w / 2, y1 = a.y + a.h / 2, x2 = b.x + b.w / 2, y2 = b.y + b.h / 2;
    parts.push(`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#64748b" stroke-width="1.5"${e.dashed ? ' stroke-dasharray="6 4"' : ''} marker-end="url(#arrow)"/>`);
  }
  for (const n of doc.nodes) {
    const b = boxes.get(n.id)!;
    if (n.type === 'draw' && n.data.path) {
      parts.push(`<g transform="translate(${b.x},${b.y})"><path d="${escXml(n.data.path)}" fill="none" stroke="${escXml(n.data.stroke || '#0f172a')}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></g>`);
      continue;
    }
    const fill = n.type === 'note' ? NOTE_SVG_FILL[n.data.color ?? 'yellow'] : n.type === 'text' ? 'none' : '#f8fafc';
    const stroke = n.type === 'text' ? 'none' : '#cbd5e1';
    const rx = n.data.shape === 'circle' || n.data.shape === 'pill' || n.data.shape === 'rounded' ? Math.min(b.w, b.h) / 2 : 8;
    if (fill !== 'none' || stroke !== 'none') {
      parts.push(`<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${rx}" fill="${fill}" stroke="${stroke}"/>`);
    }
    const label = n.type === 'kpi' ? `${n.data.label ?? ''}: ${n.data.text}` : n.data.text;
    if (label) {
      parts.push(`<text x="${b.x + b.w / 2}" y="${b.y + b.h / 2}" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif" font-size="13" fill="#0f172a">${escXml(label.slice(0, 120))}</text>`);
    }
  }
  parts.push('</svg>');
  return parts.join('');
}

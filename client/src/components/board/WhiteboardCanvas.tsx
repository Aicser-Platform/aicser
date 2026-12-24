'use client';

/**
 * Board: a lightweight whiteboard & diagramming canvas on React Flow:
 * - Resizable sticky notes, text, 9 vector shapes, KPI cards, and freehand / AutoDraw sketches
 * - Connectors, Mermaid flowchart import, and JSON / SVG / PNG export
 * - Synced to `office_files` when in a project (with localStorage draft fallback)
 */
import '@xyflow/react/dist/style.css';
import '@/styles/flow.css';
import {
  Background,
  ConnectionMode,
  Controls,
  Handle,
  MarkerType,
  MiniMap,
  NodeResizer,
  Position,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react';
import { ChevronDown, Circle, Cloud, Database, Diamond, Download, Gauge, GitBranch, Pencil, Square, StickyNote, Trash2, Triangle, Type, Upload, Wand2, Shapes } from 'lucide-react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/aicser-ui/button';
import { confirm } from '@/components/aicser-ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Textarea } from '@/components/aicser-ui/textarea';
import { useThemePreference } from '@/lib/desktop/theme';
import { notify } from '@/lib/ui/notify';
import { cn } from '@/lib/ui/utils';
import { useProjectStore } from '@/stores/useProjectStore';
import { isAiFrontendEnabled } from '@/utils/aiAvailability';
import { isEnterpriseEdition } from '@/utils/appPaths';
import {
  BOARD_SHAPES,
  BOARD_STORAGE_KEY,
  NOTE_COLORS,
  boardStore,
  boardText,
  boardToSvg,
  emptyBoard,
  parseBoard,
  parseMermaidFlowchart,
  recognizeStrokeShape,
  type BoardDoc,
  type BoardEdge,
  type BoardNode,
  type BoardNodeData,
  type BoardNodeKind,
  type BoardShape,
  type NoteColor,
  type Point2D,
} from '@/lib/board/model';

type FlowNode = Node<BoardNodeData, BoardNodeKind>;

const NOTE_BG: Record<NoteColor, string> = {
  yellow: 'bg-amber-100 text-amber-950 dark:bg-amber-300/20 dark:text-amber-50',
  pink: 'bg-pink-100 text-pink-950 dark:bg-pink-300/20 dark:text-pink-50',
  blue: 'bg-sky-100 text-sky-950 dark:bg-sky-300/20 dark:text-sky-50',
  green: 'bg-emerald-100 text-emerald-950 dark:bg-emerald-300/20 dark:text-emerald-50',
  purple: 'bg-violet-100 text-violet-950 dark:bg-violet-300/20 dark:text-violet-50',
};

const SHAPE_LABEL: Record<BoardShape, string> = {
  rect: 'Rectangle',
  rounded: 'Rounded',
  pill: 'Pill',
  diamond: 'Decision',
  circle: 'Circle',
  triangle: 'Triangle',
  parallelogram: 'Input / Output',
  database: 'Database',
  cloud: 'Cloud',
};

const SHAPE_ICON: Record<BoardShape, React.ReactNode> = {
  rect: <Square className="size-3.5" />,
  rounded: <Square className="size-3.5 rounded" />,
  pill: <Square className="size-3.5 rounded-full" />,
  diamond: <Diamond className="size-3.5" />,
  circle: <Circle className="size-3.5" />,
  triangle: <Triangle className="size-3.5" />,
  parallelogram: <Square className="size-3.5 -skew-x-12" />,
  database: <Database className="size-3.5" />,
  cloud: <Cloud className="size-3.5" />,
};

const HANDLES = (
  <>
    <Handle type="source" position={Position.Top} id="t" />
    <Handle type="source" position={Position.Right} id="r" />
    <Handle type="source" position={Position.Bottom} id="b" />
    <Handle type="source" position={Position.Left} id="l" />
  </>
);

function Resizer({ visible, minWidth = 96, minHeight = 44 }: { visible?: boolean; minWidth?: number; minHeight?: number }) {
  return (
    <NodeResizer
      isVisible={Boolean(visible)}
      minWidth={minWidth}
      minHeight={minHeight}
      lineClassName="!border-primary"
      handleClassName="!size-2 !rounded-sm !border-background !bg-primary"
    />
  );
}

/** Text that edits in place on double-click; the edit commits on blur or ⌘/Ctrl+Enter. */
function EditableText({ id, field, value, className, placeholder }: {
  id: string; field: 'text' | 'label'; value: string; className?: string; placeholder?: string;
}) {
  const { updateNodeData } = useReactFlow();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  useEffect(() => { if (!editing) setDraft(value); }, [value, editing]);
  if (editing) {
    return (
      <textarea
        autoFocus
        className={cn('nodrag nowheel w-full resize-none bg-transparent outline-none', className)}
        value={draft}
        rows={Math.max(1, draft.split('\n').length)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => { setEditing(false); updateNodeData(id, { [field]: draft }); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) (e.target as HTMLTextAreaElement).blur();
        }}
      />
    );
  }
  return (
    <div className={cn('whitespace-pre-wrap break-words', !value && 'opacity-50', className)} onDoubleClick={() => setEditing(true)}>
      {value || placeholder}
    </div>
  );
}

function NoteNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={cn('h-full min-h-24 w-full min-w-36 rounded-md p-3 text-sm shadow-sm', NOTE_BG[data.color ?? 'yellow'], selected && 'ring-2 ring-primary')}>
      <Resizer visible={selected} minWidth={120} minHeight={80} />
      {HANDLES}
      <EditableText id={id} field="text" value={data.text} />
    </div>
  );
}

function TextNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={cn('h-full w-full min-w-20 rounded px-1.5 py-0.5 text-base font-medium text-foreground', selected && 'ring-1 ring-primary')}>
      <Resizer visible={selected} minWidth={80} minHeight={32} />
      {HANDLES}
      <EditableText id={id} field="text" value={data.text} />
    </div>
  );
}

function ShapeNode({ id, data, selected }: NodeProps<FlowNode>) {
  const shape = data.shape ?? 'rect';
  if (shape === 'triangle' || shape === 'database' || shape === 'cloud' || shape === 'diamond') {
    return (
      <div className={cn('relative flex h-full min-h-14 w-full min-w-28 items-center justify-center px-3 py-2 text-center text-sm text-card-foreground', selected && 'ring-2 ring-primary rounded-md')}>
        <Resizer visible={selected} minWidth={100} minHeight={56} />
        {HANDLES}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 size-full text-card stroke-border" aria-hidden="true">
          {shape === 'triangle' ? <polygon points="50,3 97,97 3,97" fill="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" /> : null}
          {shape === 'diamond' ? <polygon points="50,3 97,50 50,97 3,50" fill="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" /> : null}
          {shape === 'database' ? (
            <>
              <path d="M5,18 C5,8 95,8 95,18 L95,82 C95,92 5,92 5,82 Z" fill="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
              <ellipse cx="50" cy="18" rx="45" ry="10" fill="none" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
            </>
          ) : null}
          {shape === 'cloud' ? (
            <path d="M25,84 L76,84 C88,84 96,75 96,64 C96,54 88,46 79,45 C76,28 62,16 46,16 C31,16 19,27 17,42 C9,44 4,52 4,62 C4,74 13,84 25,84 Z" fill="currentColor" strokeWidth="2.5" vectorEffect="non-scaling-stroke" />
          ) : null}
        </svg>
        <div className="relative z-10 w-full">
          <EditableText id={id} field="text" value={data.text} />
        </div>
      </div>
    );
  }
  return (
    <div
      className={cn(
        'flex h-full min-h-14 w-full min-w-28 items-center justify-center border bg-card px-3 py-2 text-center text-sm text-card-foreground',
        shape === 'rect' && 'rounded-md',
        shape === 'rounded' && 'rounded-2xl',
        shape === 'pill' && 'rounded-full',
        shape === 'circle' && 'rounded-full',
        shape === 'parallelogram' && '-skew-x-12 rounded-sm',
        selected && 'ring-2 ring-primary',
      )}
    >
      <Resizer visible={selected} minWidth={96} minHeight={52} />
      {HANDLES}
      <div className={shape === 'parallelogram' ? 'skew-x-12 w-full' : 'w-full'}>
        <EditableText id={id} field="text" value={data.text} />
      </div>
    </div>
  );
}

function KpiNode({ id, data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={cn('h-full w-full min-w-40 rounded-lg border bg-card p-3 text-card-foreground shadow-sm', selected && 'ring-2 ring-primary')}>
      <Resizer visible={selected} minWidth={140} minHeight={76} />
      {HANDLES}
      <EditableText id={id} field="label" value={data.label ?? ''} className="text-xs font-medium uppercase tracking-wide text-muted-foreground" />
      <EditableText id={id} field="text" value={data.text} className="mt-1 text-2xl font-semibold tabular-nums" />
    </div>
  );
}

function DrawNode({ data, selected }: NodeProps<FlowNode>) {
  return (
    <div className={cn('h-full w-full min-h-8 min-w-8', selected && 'ring-1 ring-primary rounded')}>
      <Resizer visible={selected} minWidth={36} minHeight={36} />
      {HANDLES}
      <svg viewBox={data.viewBox || '0 0 100 100'} preserveAspectRatio="none" className="size-full overflow-visible">
        <path
          d={data.path || ''}
          fill="none"
          stroke={data.stroke || 'currentColor'}
          strokeWidth={2.5}
          strokeLinecap="round"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    </div>
  );
}

const NODE_TYPES = { note: NoteNode, text: TextNode, shape: ShapeNode, kpi: KpiNode, draw: DrawNode };

const toFlowNode = (n: BoardNode): FlowNode => ({
  id: n.id,
  type: n.type,
  position: n.position,
  data: n.data,
  ...(n.style ? { style: n.style } : {}),
});

const toFlowEdge = (e: BoardEdge): Edge => ({
  id: e.id,
  source: e.source,
  target: e.target,
  label: e.label,
  animated: false,
  style: e.dashed ? { strokeDasharray: '6 4' } : undefined,
  markerEnd: { type: MarkerType.ArrowClosed },
  data: e.dashed ? { dashed: true } : undefined,
});

const toDoc = (nodes: FlowNode[], edges: Edge[]): BoardDoc => ({
  version: 1,
  nodes: nodes.map((n) => {
    const w = typeof n.measured?.width === 'number' ? n.measured.width : typeof n.style?.width === 'number' ? n.style.width : undefined;
    const h = typeof n.measured?.height === 'number' ? n.measured.height : typeof n.style?.height === 'number' ? n.style.height : undefined;
    return {
      id: n.id,
      type: n.type as BoardNodeKind,
      position: n.position,
      ...(w || h ? { style: { ...(w ? { width: Math.round(w) } : {}), ...(h ? { height: Math.round(h) } : {}) } } : {}),
      data: n.data,
    };
  }),
  edges: edges.map((e) => ({
    id: e.id, source: e.source, target: e.target,
    ...(typeof e.label === 'string' && e.label ? { label: e.label } : {}),
    ...((e.data as { dashed?: boolean } | undefined)?.dashed ? { dashed: true } : {}),
  })),
});

function loadSaved(): BoardDoc {
  if (typeof window === 'undefined') return emptyBoard();
  try {
    return parseBoard(window.localStorage.getItem(BOARD_STORAGE_KEY)) ?? emptyBoard();
  } catch {
    return emptyBoard();
  }
}

let seq = 0;
const newId = (kind: string) => `${kind}-${Date.now().toString(36)}-${(seq += 1)}`;

function Canvas() {
  const t = useTranslations('board');
  const router = useRouter();
  const searchParams = useSearchParams();
  const boardIdParam = searchParams?.get('id') || null;
  const projectId = useProjectStore((s) => s.currentProjectId);
  const theme = useThemePreference();
  const flow = useReactFlow();
  const initial = useMemo(loadSaved, []);
  const [nodes, setNodes, onNodesChange] = useNodesState<FlowNode>(initial.nodes.map(toFlowNode));
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>(initial.edges.map(toFlowEdge));
  const [color, setColor] = useState<NoteColor>('yellow');
  const [shapeKind, setShapeKind] = useState<BoardShape>('rect');
  const [drawMode, setDrawMode] = useState(false);
  const [autoDraw, setAutoDraw] = useState(true);
  const [liveStroke, setLiveStroke] = useState<Point2D[]>([]);
  const [mermaidOpen, setMermaidOpen] = useState(false);
  const [mermaid, setMermaid] = useState('flowchart TD\n  A[Idea] --> B{Worth it?}\n  B -->|yes| C[Plan]\n  B -->|no| D[Park]');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const remoteRef = useRef<{ id: string; version: number } | null>(null);
  const canAsk = isEnterpriseEdition() && isAiFrontendEnabled();

  useEffect(() => {
    if (!boardIdParam) return undefined;
    let active = true;
    boardStore.get(boardIdParam)
      .then(({ summary, body }) => {
        if (!active) return;
        remoteRef.current = { id: summary.id, version: summary.version };
        setNodes(body.nodes.map(toFlowNode));
        setEdges(body.edges.map(toFlowEdge));
      })
      .catch(() => { /* keep local draft if remote is unavailable */ });
    return () => { active = false; };
  }, [boardIdParam, setNodes, setEdges]);

  useEffect(() => {
    const doc = toDoc(nodes, edges);
    const id = setTimeout(() => {
      try {
        window.localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify(doc));
      } catch {
        /* storage full or blocked */
      }
      if (remoteRef.current) {
        const ref = remoteRef.current;
        void boardStore
          .update(ref.id, { body: doc as BoardDoc & Record<string, unknown>, meta: { nodes: doc.nodes.length } }, ref.version)
          .then((s) => { remoteRef.current = { id: s.id, version: s.version }; })
          .catch(() => { /* conflict or offline */ });
      } else if (boardIdParam === null && doc.nodes.length > 0 && projectId) {
        void boardStore
          .create({ title: t('title'), body: doc as BoardDoc & Record<string, unknown>, meta: { nodes: doc.nodes.length } }, String(projectId))
          .then((s) => {
            remoteRef.current = { id: s.id, version: s.version };
            router.replace(`/board?id=${encodeURIComponent(s.id)}`);
          })
          .catch(() => { /* offline / unauthenticated */ });
      }
    }, 600);
    return () => clearTimeout(id);
  }, [nodes, edges, boardIdParam, projectId, router, t]);

  const onConnect = useCallback(
    (c: Connection) => setEdges((eds) => addEdge({ ...c, id: newId('e'), markerEnd: { type: MarkerType.ArrowClosed } }, eds)),
    [setEdges],
  );

  const center = useCallback(() => {
    const el = document.querySelector('.aicser-board .react-flow');
    const rect = el?.getBoundingClientRect();
    const p = flow.screenToFlowPosition({
      x: rect ? rect.left + rect.width / 2 : window.innerWidth / 2,
      y: rect ? rect.top + rect.height / 2 : window.innerHeight / 2,
    });
    return { x: p.x - 80 + ((seq % 5) * 24), y: p.y - 40 + ((seq % 5) * 24) };
  }, [flow]);

  const add = (type: BoardNodeKind, shapeOverride?: BoardShape) => {
    const chosen = shapeOverride ?? shapeKind;
    const data: BoardNodeData =
      type === 'note' ? { text: t('new_note'), color }
      : type === 'text' ? { text: t('new_text') }
      : type === 'shape' ? { text: t('new_shape'), shape: chosen }
      : { label: t('new_kpi_label'), text: t('new_kpi_value') };
    const defaultStyle =
      type === 'note' ? { width: 176, height: 112 }
      : type === 'shape' ? { width: chosen === 'circle' ? 112 : 176, height: chosen === 'circle' ? 112 : 64 }
      : type === 'kpi' ? { width: 176, height: 84 }
      : undefined;
    setNodes((ns) => [
      ...ns.map((n) => ({ ...n, selected: false })),
      { id: newId(type), type, position: center(), data, ...(defaultStyle ? { style: defaultStyle } : {}), selected: true },
    ]);
  };

  const finishStroke = (pts: Point2D[]) => {
    if (pts.length < 3) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const [x, y] of pts) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const w = Math.max(24, maxX - minX);
    const h = Math.max(24, maxY - minY);
    const recognized = autoDraw ? recognizeStrokeShape(pts) : null;
    if (recognized) {
      const topLeft = flow.screenToFlowPosition({ x: minX, y: minY });
      const botRight = flow.screenToFlowPosition({ x: maxX, y: maxY });
      const fw = Math.max(80, Math.round(botRight.x - topLeft.x));
      const fh = Math.max(48, Math.round(botRight.y - topLeft.y));
      setNodes((ns) => [
        ...ns.map((n) => ({ ...n, selected: false })),
        {
          id: newId('shape'),
          type: 'shape',
          position: topLeft,
          style: { width: fw, height: recognized === 'circle' ? fw : fh },
          data: { text: '', shape: recognized },
          selected: true,
        },
      ]);
      return;
    }
    const topLeft = flow.screenToFlowPosition({ x: minX, y: minY });
    const botRight = flow.screenToFlowPosition({ x: maxX, y: maxY });
    const fw = Math.max(36, Math.round(botRight.x - topLeft.x));
    const fh = Math.max(36, Math.round(botRight.y - topLeft.y));
    const rel = pts.map(([x, y]) => [Number((x - minX).toFixed(1)), Number((y - minY).toFixed(1))]);
    const path = rel.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x},${y}`).join(' ');
    setNodes((ns) => [
      ...ns,
      {
        id: newId('draw'),
        type: 'draw',
        position: topLeft,
        style: { width: fw, height: fh },
        data: { text: '', path, viewBox: `0 0 ${Math.round(w)} ${Math.round(h)}`, stroke: theme === 'dark' ? '#e2e8f0' : '#0f172a' },
      },
    ]);
  };

  const importMermaid = () => {
    const { nodes: mn, edges: me } = parseMermaidFlowchart(mermaid, { origin: center() });
    if (!mn.length) {
      notify.warning(t('mermaid_empty'));
      return;
    }
    setNodes((ns) => [...ns, ...mn.map(toFlowNode)]);
    setEdges((es) => [...es, ...me.map(toFlowEdge)]);
    setMermaidOpen(false);
    setTimeout(() => flow.fitView({ padding: 0.2, duration: 300 }), 50);
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportJson = () => {
    downloadBlob(
      new Blob([JSON.stringify(toDoc(nodes, edges), null, 2)], { type: 'application/json' }),
      `board-${new Date().toISOString().slice(0, 10)}.json`,
    );
  };

  const exportSvg = () => {
    const svg = boardToSvg(toDoc(nodes, edges));
    downloadBlob(new Blob([svg], { type: 'image/svg+xml' }), `board-${new Date().toISOString().slice(0, 10)}.svg`);
  };

  const exportPng = () => {
    const svg = boardToSvg(toDoc(nodes, edges));
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      const scale = 2;
      const canvas = document.createElement('canvas');
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) downloadBlob(blob, `board-${new Date().toISOString().slice(0, 10)}.png`);
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const importJson = async (file: File | undefined) => {
    if (!file) return;
    const doc = parseBoard(await file.text());
    if (!doc) {
      notify.error(t('import_failed'));
      return;
    }
    setNodes(doc.nodes.map(toFlowNode));
    setEdges(doc.edges.map(toFlowEdge));
    setTimeout(() => flow.fitView({ padding: 0.2 }), 50);
  };

  const clear = async () => {
    if (!(await confirm({ title: t('clear_confirm'), danger: true, okText: t('clear') }))) return;
    setNodes([]);
    setEdges([]);
  };

  const askAicser = () => {
    const notes = boardText(toDoc(nodes, edges));
    const prompt = notes ? `${t('ask_context')}:\n${notes}\n\n` : '';
    router.push(`/chat?prompt=${encodeURIComponent(prompt)}`);
  };

  const hasSelection = nodes.some((n) => n.selected) || edges.some((e) => e.selected);

  return (
    <div className="aicser-board flex h-full min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 border-b px-4 py-2" role="toolbar" aria-label={t('title')}>
        <Button size="sm" variant="outline" onClick={() => { setDrawMode(false); add('note'); }}><StickyNote /> {t('add_note')}</Button>
        <div className="flex items-center gap-1 px-1" role="radiogroup" aria-label={t('color')}>
          {NOTE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={c}
              onClick={() => setColor(c)}
              className={cn('size-4 rounded-full border', NOTE_BG[c], color === c && 'ring-2 ring-primary ring-offset-1 ring-offset-background')}
            />
          ))}
        </div>
        <Button size="sm" variant="ghost" onClick={() => { setDrawMode(false); add('text'); }}><Type /> {t('add_text')}</Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="ghost">
              {SHAPE_ICON[shapeKind]}
              {t('add_shape')}
              <ChevronDown className="size-3 opacity-60" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {BOARD_SHAPES.map((s) => (
              <DropdownMenuItem key={s} onSelect={() => { setDrawMode(false); setShapeKind(s); add('shape', s); }}>
                {SHAPE_ICON[s]}
                {SHAPE_LABEL[s]}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button size="sm" variant="ghost" onClick={() => { setDrawMode(false); add('kpi'); }}><Gauge /> {t('add_kpi')}</Button>
        <Button size="sm" variant={drawMode ? 'secondary' : 'ghost'} onClick={() => setDrawMode((v) => !v)}>
          <Pencil /> {t('draw')}
        </Button>
        {drawMode ? (
          <Button size="sm" variant={autoDraw ? 'secondary' : 'ghost'} onClick={() => setAutoDraw((v) => !v)} title={t('autodraw_hint')}>
            <Shapes /> {t('autodraw')}
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={() => setMermaidOpen(true)}><GitBranch /> {t('import_mermaid')}</Button>
        <div className="ml-auto flex items-center gap-1.5">
          {hasSelection ? (
            <Button size="sm" variant="ghost" onClick={() => {
              setNodes((ns) => ns.filter((n) => !n.selected));
              setEdges((es) => es.filter((e) => !e.selected));
            }}>
              <Trash2 /> {t('delete_selected')}
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost" disabled={!nodes.length}>
                <Download /> {t('export_json')} <ChevronDown className="size-3 opacity-60" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={exportPng}>PNG</DropdownMenuItem>
              <DropdownMenuItem onSelect={exportSvg}>SVG</DropdownMenuItem>
              <DropdownMenuItem onSelect={exportJson}>JSON</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button size="sm" variant="ghost" onClick={() => fileRef.current?.click()}><Upload /> {t('import_json')}</Button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { void importJson(e.target.files?.[0]); e.target.value = ''; }} />
          <Button size="sm" variant="ghost" onClick={() => void clear()} disabled={!nodes.length}>{t('clear')}</Button>
          {canAsk ? <Button size="sm" variant="outline" onClick={askAicser}><Wand2 /> {t('ask_ai')}</Button> : null}
        </div>
      </div>
      <div className="relative min-h-0 flex-1">
        <ReactFlow<FlowNode, Edge>
          className="aicser-flow"
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
          onConnect={onConnect}
          connectionMode={ConnectionMode.Loose}
          colorMode={theme}
          deleteKeyCode={['Backspace', 'Delete']}
          fitView={nodes.length > 0}
          minZoom={0.2}
          maxZoom={2.5}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={20} />
          <Controls showInteractive={false} />
          {nodes.length > 8 ? <MiniMap pannable zoomable /> : null}
        </ReactFlow>
        {drawMode ? (
          <svg
            className="absolute inset-0 z-20 size-full cursor-crosshair touch-none"
            onPointerDown={(e) => {
              (e.currentTarget as Element).setPointerCapture(e.pointerId);
              setLiveStroke([[e.clientX, e.clientY]]);
            }}
            onPointerMove={(e) => {
              if (!liveStroke.length) return;
              setLiveStroke((pts) => [...pts, [e.clientX, e.clientY]]);
            }}
            onPointerUp={() => {
              const pts = liveStroke;
              setLiveStroke([]);
              finishStroke(pts);
            }}
          >
            {liveStroke.length > 1 ? (
              <path
                d={liveStroke.map(([x, y], i) => {
                  const rect = (document.querySelector('.aicser-board .react-flow') as HTMLElement | null)?.getBoundingClientRect();
                  const rx = x - (rect?.left ?? 0);
                  const ry = y - (rect?.top ?? 0);
                  return `${i === 0 ? 'M' : 'L'}${rx},${ry}`;
                }).join(' ')}
                fill="none"
                stroke={theme === 'dark' ? '#e2e8f0' : '#0f172a'}
                strokeWidth={2.5}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ) : null}
          </svg>
        ) : null}
        {!nodes.length && !drawMode ? (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1 text-center">
            <p className="m-0 text-base font-medium text-foreground">{t('empty_title')}</p>
            <p className="m-0 max-w-sm text-sm text-muted-foreground">{t('empty_body')}</p>
          </div>
        ) : null}
      </div>
      <Dialog open={mermaidOpen} onOpenChange={setMermaidOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('mermaid_title')}</DialogTitle>
            <DialogDescription>{t('mermaid_hint')}</DialogDescription>
          </DialogHeader>
          <Textarea rows={8} className="font-mono text-xs" value={mermaid} onChange={(e) => setMermaid(e.target.value)} />
          <DialogFooter>
            <Button onClick={importMermaid}>{t('mermaid_apply')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function WhiteboardCanvas() {
  return (
    <ReactFlowProvider>
      <Canvas />
    </ReactFlowProvider>
  );
}

export default WhiteboardCanvas;

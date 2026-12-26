'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  Check, Code, Copy, Database, Download, Eraser, FileText, Globe, History, Users, Lock, MoreHorizontal,
  Play, Plus, RefreshCw, Save, Share2, ShieldCheck, Square, Clock, Trash2,
} from 'lucide-react';
import { notify } from '@/lib/ui/notify';
import { AicserUi, AicserUiInline } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { useThemeMode } from '@/components/Providers/ThemeModeContext';
import { useDataSources } from '@/hooks/useDataSources';
import { useAiAvailability } from '@/hooks/useAiAvailability';
import { useProjectStore } from '@/stores/useProjectStore';
import { enhancedDataService } from '@/services/enhancedDataService';
import { fetchApi } from '@/utils/api';
import { isEnterpriseEdition } from '@/utils/appPaths';
import {
  newCellId, nextResultName, notebookService,
  type CellOutput, type CellType, type Notebook, type NotebookCell as Cell, type NotebookSettings,
} from '@/services/notebookService';
import { defaultParamValues, substituteParameters } from '../utils/parameters';
import { NotebookGovernanceDrawer, emptySettings } from './NotebookGovernanceDrawer';
import { useLiveRoom } from '@/hooks/useLiveRoom';
import { LiveValue } from '@/lib/live/value';
import { rebase } from '@/lib/live/json';
import { LivePeers } from '@/components/live/LivePeers';

const NOTEBOOK_SYNC = { textKeys: new Set(['source']), listKeys: new Set(['cells']) };
import { usePythonRuntime, type Frame, type PythonRun } from '../hooks/usePythonRuntime';
import { keptFiles, useNotebookFiles, type NotebookFileRow } from '../hooks/useNotebookFiles';
import { FilesPanel, VariablesPanel } from './SessionPanels';
import { withValue, type Control } from './CellControls';
import { NotebookCell, TYPE_ICON, type EditorHandle, type ResultInfo } from './NotebookCell';
import { toCsv, toTsv, type OutputAction } from './CellOutputView';
import { AddBar } from './AddBar';
import { BlockHandle } from './BlockHandle';
import { activeSlashLine } from './BlockSlashMenu';
import { DataSidebar } from './DataSidebar';
import { outlineFromCells } from '../utils/notebookOutline';
import { setNotebookFrames, setNotebookInspector, setNotebookSources } from './pythonCompletion';
import { PublishDialog, type PublishTarget } from './PublishDialog';
import { createPythonBridge } from './pythonBridge';
import { installPackage } from './installPackage';
import { openAsWorkbook } from '../../sheets/components/openAsWorkbook';
import { configureInlineAi, type InlineRequest } from './inlineAi';
import { VersionHistoryDrawer } from './VersionHistoryDrawer';
import { ScheduleDialog, notebookRuns } from './ScheduleDialog';
import { DashboardCollabCommentsPanel } from '../../dashboards/components/DashboardCollabCommentsPanel';
import { suggestChart, suggestPivot } from './chartDefaults';
import { pivot } from './chartShape';
import { pivotGrid } from './PivotView';
import { schemaFor, tableName } from './sqlCompletion';
import { chartImage } from './NotebookChart';
import { notebookHtml, printHtml } from './notebookExport';
import { DocumentToolbar } from '@/components/work-surface/DocumentToolbar';
import { SurfaceInlineAsk } from '@/ee';
import { AskAicserSheet } from '@/components/agent-panel/AskAicserSheet';
import { AicserCaret } from '@/components/office/AicserCaret';
import { inlineAskShortcutLabel, isInlineAskShortcut, type PendingSurfaceQuestion } from '@/agent/inlineAsk';
import '@/components/work-surface/work-surface.css';
import '../notebooks.css';
import '../../dashboards/styles/comments.css';
import { useUiText } from '@/lib/i18n/uiText';

const OUTPUT_ROWS = 200;
const SIDEBAR_KEY = 'aicser.notebook.sidebar';

/** What a cell's output was computed from; when it changes the output is out of date. */
const INLINE_AI_KEY = 'aicser.notebook.inlineAi';
const signature = (c: Cell) => `${c.data_source_id ?? ''}\u0000${c.source}`;

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/** Python errors start at the user's code: the runtime's own frames (Pyodide internals) are
 * dropped, the way Jupyter shows a traceback. */
export function cleanTraceback(text: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^\s*File "<exec>"/.test(l));
  if (start <= 0) return text;
  const header = lines.findIndex((l) => l.startsWith('Traceback'));
  return [header >= 0 ? lines[header] : 'Traceback (most recent call last):', ...lines.slice(start)].join('\n');
}

/** What a Python cell showed, as the output kept with it. */
function pythonOutput(out: PythonRun, ranAt: string): CellOutput {
  const stdout = out.stdout?.trim() || undefined;
  if (out.result?.kind === 'table') {
    return { kind: 'table', columns: out.result.columns, rows: out.result.rows, row_count: out.result.row_count, text: stdout, html: out.html, ran_at: ranAt, duration_ms: out.duration_ms };
  }
  const text = [stdout, out.result?.kind === 'text' ? out.result.text : undefined].filter(Boolean).join('\n');
  return { kind: out.images.length ? 'image' : 'text', text: text || undefined, html: out.html, image: out.images[0], ran_at: ranAt, duration_ms: out.duration_ms };
}

function safeFileName(name: string): string {
  return name.replace(/[^\w\- ]+/g, '').trim() || 'notebook';
}

type Result = Frame & { row_count: number; version: number };

function toRows(data: unknown[], columns: string[]): unknown[][] {
  return data.map((r) => (Array.isArray(r) ? r : columns.map((c) => (r as Record<string, unknown>)[c])));
}

export function NotebookEditor({ notebookId }: { notebookId: string }) {
  const uiText = useUiText();
  const t = useTranslations('notebooks');
  const tAsk = useTranslations('surface_copilot');
  const message = notify;
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isDarkMode } = useThemeMode();
  const projectId = useProjectStore((s) => s.currentProjectId);
  const { dataSources } = useDataSources();
  const ai = useAiAvailability(false, isEnterpriseEdition());
  const py = usePythonRuntime(useCallback(() => keptFiles(notebookId), [notebookId]));

  const [nb, setNb] = useState<Notebook | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cells, setCells] = useState<Cell[]>([]);
  const [title, setTitle] = useState('');
  const [saveState, setSaveState] = useState<'saved' | 'dirty' | 'saving' | 'conflict' | 'error'>('saved');
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [runningId, setRunningId] = useState<string | null>(null);
  const [runningAll, setRunningAll] = useState(false);
  const [liveImages, setLiveImages] = useState<Record<string, string[]>>({});
  /** What the running cell has printed so far. */
  const [liveText, setLiveText] = useState<{ id: string; text: string } | null>(null);
  /** The controls (ipywidgets) each cell shows, while this session lasts. */
  const [controls, setControls] = useState<Record<string, Control[]>>({});
  const controlsRef = useRef(controls);
  controlsRef.current = controls;
  /** A running cell's input(), waiting for an answer. */
  const [asking, setAsking] = useState<{ id: string; prompt: string; answer: (text: string) => void; cancel: () => void } | null>(null);
  const [chartFrames, setChartFrames] = useState<Record<string, Frame>>({});
  const [resultsTick, setResultsTick] = useState(0);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveFrom, setSaveFrom] = useState<string | undefined>();
  const [saveName, setSaveName] = useState('');
  const [savingDataset, setSavingDataset] = useState(false);
  const [execCounts, setExecCounts] = useState<Record<string, number>>({});
  const [ranSig, setRanSig] = useState<Record<string, string>>({});
  const [focusedId, setFocusedId] = useState<string | null>(null);
  const [aicserWorking, setAicserWorking] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try {
      return typeof window === 'undefined' || window.localStorage.getItem(SIDEBAR_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [sideSource, setSideSource] = useState<string | null>(null);
  const [publishing, setPublishing] = useState<{ cellId: string; target: PublishTarget } | null>(null);
  const [notebookSettings, setNotebookSettings] = useState<NotebookSettings>(emptySettings);
  const [paramValues, setParamValues] = useState<Record<string, unknown>>({});
  const [governanceOpen, setGovernanceOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  // ⌘J at a cell: a one-line question about that cell, answered (and applied) by the AI panel.
  const [inlineAskCell, setInlineAskCell] = useState<string | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<PendingSurfaceQuestion | null>(null);
  // Edited together: cells, their code and the title merge as people type (lib/live); one person's tab saves.
  const live = useLiveRoom('notebook', notebookId, Boolean(nb));
  const room = live.room;
  const emitFocus = useCallback((cellId: string | null) => room?.awareness.setLocalStateField('cell', cellId), [room]);

  const results = useRef(new Map<string, Result>());
  const versionRef = useRef(1);
  const cellsRef = useRef<Cell[]>([]);
  cellsRef.current = cells;
  const execSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const stopRef = useRef(false);
  const runningKind = useRef<CellType | null>(null);
  const editors = useRef(new Map<string, EditorHandle>());
  const pendingFocus = useRef<string | null>(null);
  const sidebarSourceRef = useRef<string | null>(null);
  const readOnly = nb
    ? !(nb.can_edit ?? nb.is_owner) || room?.role === 'view' ||
      (notebookSettings.certification.status === 'approved' &&
        notebookSettings.certification.locks_edits === true)
    : true;

  const files = useNotebookFiles(notebookId, py, !readOnly);
  useEffect(() => {
    setNotebookInspector({ about: py.about, members: py.members });
    return () => setNotebookInspector(null);
  }, [py.about, py.members]);

  const load = useCallback(async () => {
    try {
      const data = await notebookService.get(notebookId);
      setNb(data);
      setCells(data.cells || []);
      setRanSig(Object.fromEntries((data.cells || []).filter((c) => c.output).map((c) => [c.id, signature(c)])));
      setTitle(data.title);
      const settings = data.settings ?? emptySettings;
      setNotebookSettings(settings);
      setParamValues(defaultParamValues(settings.parameters));
      versionRef.current = data.version;
      lastSavedRef.current = { title: data.title, cells: data.cells || [] };
      setSaveState('saved');
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('load_failed'));
    }
  }, [notebookId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const titleRef = useRef(title);
  titleRef.current = title;
  const lastSavedRef = useRef<{ title: string; cells: Cell[] } | null>(null);
  const saveNow = useCallback(async () => {
    if (!nb || readOnly) return;
    if (room && !room.saves) {
      setSaveState('saved'); // the room's saver writes everyone's changes
      return;
    }
    setSaveState('saving');
    try {
      const snapshot = { title: titleRef.current, cells: cellsRef.current };
      const saved = await notebookService.update(nb.id, { ...snapshot, version: versionRef.current });
      versionRef.current = saved.version;
      lastSavedRef.current = snapshot;
      setSaveProblem(null);
      setSaveState((s) => (s === 'saving' ? 'saved' : s));
    } catch (err) {
      const status = (err as { status?: number })?.status;
      // The server says why (too large, an invalid result name); a network or server hiccup
      // gets no reason and is retried on its own.
      const reason = typeof status === 'number' && status >= 400 && status < 500 && err instanceof Error ? err.message : null;
      setSaveProblem(reason);
      setSaveState(status === 409 ? 'conflict' : 'error');
    }
  }, [nb, readOnly, room]);

  // A save that failed for a passing reason tries again; one the server refused waits for an edit.
  useEffect(() => {
    if (saveState !== 'error' || saveProblem) return;
    const timer = window.setTimeout(() => void saveNow(), 8000);
    return () => window.clearTimeout(timer);
  }, [saveState, saveProblem, saveNow]);

  // Autosave: a moment after the last change, like a document (Ctrl/Cmd+S saves at once).
  useEffect(() => {
    if (!nb || readOnly || saveState !== 'dirty') return;
    const timer = window.setTimeout(() => void saveNow(), 1200);
    return () => window.clearTimeout(timer);
  }, [nb, readOnly, saveState, title, cells, saveNow]);

  // Leaving with unsaved changes asks first.
  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (saveState === 'dirty' || saveState === 'saving') e.preventDefault();
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [saveState]);

  const markDirty = () => setSaveState((s) => (s === 'conflict' ? s : 'dirty'));

  const sharedRef = useRef<LiveValue<{ title: string; cells: Cell[] }> | null>(null);
  const remoteRef = useRef<{ title: string; cells: Cell[] } | null>(null);
  useEffect(() => {
    if (!room || !nb) return undefined;
    const shared = new LiveValue<{ title: string; cells: Cell[] }>(room, NOTEBOOK_SYNC, { title: titleRef.current, cells: cellsRef.current });
    sharedRef.current = shared;
    const show = (next: { title: string; cells: Cell[] }) => {
      remoteRef.current = next;
      setCells(next.cells);
      setTitle(next.title);
    };
    show(shared.current);
    let saver = room.saves;
    const offRemote = shared.onRemote((next) => {
      show(next);
      if (room.saves) markDirty();
    });
    const offPeers = room.onChange(() => {
      if (room.saves && !saver) markDirty(); // this tab now saves for the room
      saver = room.saves;
    });
    const offSaved = room.onSavedElsewhere((saved) => {
      if (saved.session === room.sid) return;
      versionRef.current = Math.max(versionRef.current, saved.version);
      setSaveState((st) => (st === 'conflict' ? 'saved' : st));
      if (room.peers.some((p) => p.sid === saved.session) || !room.saves) return;
      // Aicser, a restore or a run changed it: the saver brings that into the room, on top of what was typed since.
      void notebookService.get(notebookId).then((latest) => {
        const base = lastSavedRef.current ?? { title: latest.title, cells: [] };
        const theirs = { title: latest.title, cells: latest.cells || [] };
        const merged = rebase(base as never, theirs as never, shared.current as never) as unknown as { title: string; cells: Cell[] };
        versionRef.current = latest.version;
        lastSavedRef.current = theirs;
        shared.set(merged);
        show(merged);
        markDirty();
      });
    });
    return () => {
      offRemote();
      offPeers();
      offSaved();
      shared.stop();
      sharedRef.current = null;
    };
  }, [room, Boolean(nb)]); // eslint-disable-line react-hooks/exhaustive-deps
  // This person's edits go to the room (what just came from the room is not sent back).
  useEffect(() => {
    const shared = sharedRef.current;
    if (!shared || readOnly) return;
    const remote = remoteRef.current;
    if (remote && remote.cells === cells && remote.title === title) return;
    shared.set({ title, cells });
  }, [cells, title, readOnly]);

  const patchCell = useCallback((id: string, patch: Partial<Cell>) => {
    setCells((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    markDirty();
  }, []);

  /** Picking data for a starter query that reads the placeholder table ``data`` points it at the
   * source's first table, so templates work on databases as well as uploaded files. */
  const changeCell = useCallback((id: string, patch: Partial<Cell>) => {
    patchCell(id, patch);
    const cell = cellsRef.current.find((c) => c.id === id);
    if (!patch.data_source_id || cell?.type !== 'sql' || !/\bFROM\s+data\b/i.test(cell.source)) return;
    void schemaFor(patch.data_source_id).then((schema) => {
      const tables = schema?.tables ?? [];
      if (!tables.length || tables.some((tb) => tb.name === 'data')) return;
      const first = tableName(tables[0]).split('.').map((p) => (/^[a-z_][a-z0-9_]*$/.test(p) ? p : `"${p.replace(/"/g, '""')}"`)).join('.');
      const now = cellsRef.current.find((c) => c.id === id);
      if (now && /\bFROM\s+data\b/i.test(now.source)) patchCell(id, { source: now.source.replace(/\bFROM\s+data\b/i, `FROM ${first}`) });
    });
  }, [patchCell]);

  const addCell = useCallback((type: CellType, afterIndex: number, extra?: Partial<Cell>) => {
    const id = newCellId();
    if (type === 'sql' || type === 'python') pendingFocus.current = id;
    setCells((prev) => {
      const lastSql = [...prev.slice(0, afterIndex + 1)].reverse().find((c) => c.type === 'sql' && c.data_source_id);
      const cell: Cell = {
        id,
        type,
        source: '',
        name: type === 'sql' ? nextResultName(prev, 'q') : null,
        data_source_id: type === 'sql' ? lastSql?.data_source_id ?? null : null,
        chart: type === 'chart' ? { type: 'bar', y: [] } : type === 'pivot' ? { rows: [], columns: [], values: [] } : null,
        ...extra,
      };
      const next = [...prev];
      next.splice(afterIndex + 1, 0, cell);
      return next;
    });
    markDirty();
    return id;
  }, []);

  const lastDeleted = useRef<{ cell: Cell; index: number } | null>(null);
  const undoDelete = useCallback(() => {
    const last = lastDeleted.current;
    if (!last) return;
    lastDeleted.current = null;
    setCells((prev) => {
      const next = [...prev];
      next.splice(Math.min(last.index, next.length), 0, last.cell);
      return next;
    });
    markDirty();
    message.destroy('cell-undo');
  }, [message]);

  const removeCell = useCallback((id: string) => {
    const index = cellsRef.current.findIndex((c) => c.id === id);
    const removed = cellsRef.current[index];
    if (!removed) return;
    lastDeleted.current = { cell: removed, index };
    setCells((prev) => prev.filter((c) => c.id !== id));
    markDirty();
    message.open({
      type: 'info',
      content: (
        <span>
          {t('cell_deleted')}{' '}
          <AicserUiInline>
            <Button variant="link" size="sm" onClick={undoDelete}>{t('undo')}</Button>
          </AicserUiInline>
        </span>
      ),
      key: 'cell-undo',
      duration: 6,
    });
  }, [message, t, undoDelete]);

  const moveCell = useCallback((id: string, delta: -1 | 1) => {
    setCells((prev) => {
      const i = prev.findIndex((c) => c.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    markDirty();
  }, []);

  /** Data for a named result: this session's full result, else the saved snapshot. */
  const resultFor = useCallback((name: string): Frame | null => {
    const live = results.current.get(name);
    if (live) return live;
    const cell = cellsRef.current.find((c) => c.type === 'sql' && c.name === name && c.output?.kind === 'table');
    if (cell?.output?.columns) return { columns: cell.output.columns, rows: (cell.output.rows ?? []) as unknown[][] };
    return null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resultsTick]);

  const pySources = useMemo(
    () => dataSources.map((d) => ({ id: String(d.id), name: d.name, type: (d as { db_type?: string; type?: string }).db_type || (d as { type?: string }).type })),
    [dataSources],
  );
  useEffect(() => setNotebookSources(pySources.map((x) => x.name)), [pySources]);

  /** The data source a Python cell means: named by name or id, else the source the cells above use. */
  const pySourceId = useCallback((cell: Cell, source: string | null): string => {
    if (source) {
      const want = source.trim().toLowerCase();
      const matches = pySources.filter((s) => s.id === source.trim() || s.name.trim().toLowerCase() === want);
      if (matches.length > 1) throw new Error(t('python_source_ambiguous', { name: source }));
      if (!matches[0]) throw new Error(t('python_source_unknown', { name: source }));
      return matches[0].id;
    }
    const list = cellsRef.current;
    const id = list.slice(0, list.findIndex((c) => c.id === cell.id)).reverse().find((c) => c.type === 'sql' && c.data_source_id)?.data_source_id
      ?? list.find((c) => c.type === 'sql' && c.data_source_id)?.data_source_id
      ?? (pySources.length === 1 ? pySources[0].id : null);
    if (!id) throw new Error(t('python_source_needed'));
    return id;
  }, [pySources, t]);

  /** aicser.* in a Python cell: queries take the same governed path as a SQL cell; models,
   * forecasts and decisions call their own APIs (see pythonBridge). */
  const bridgeFor = useCallback((cell: Cell, signal: AbortSignal) => createPythonBridge({
    api: (endpoint, init) => fetchApi(endpoint, init),
    projectId: projectId ? String(projectId) : null,
    signal,
    sourceId: (source) => pySourceId(cell, source),
    query: async (sql, source) => {
      const res = await enhancedDataService.executeMultiEngineQuery(sql, pySourceId(cell, source), undefined, true, signal, projectId);
      if (!res.success) throw new Error(res.error || t('query_failed'));
      const columns = ((res.columns || []) as Array<string | { name: string }>).map((c) => (typeof c === 'string' ? c : c.name));
      const cols = columns.length ? columns : Object.keys((res.data?.[0] as Record<string, unknown>) || {});
      return { columns: cols, rows: toRows(res.data || [], cols) };
    },
    text: {
      enterpriseOnly: t('python_ee_only'),
      notFound: (what, name) => t(what === 'model' ? 'python_model_unknown' : 'python_decision_unknown', { name }),
      ambiguous: (what, name) => t(what === 'model' ? 'python_model_ambiguous' : 'python_decision_ambiguous', { name }),
    },
  }), [projectId, pySourceId, t]);

  /** What a Python cell may ask the page for: aicser.* calls, a package, or an answer to input(). */
  const loaderFor = useCallback((cell: Cell, signal: AbortSignal) => {
    const bridge = bridgeFor(cell, signal);
    return (kind: string, payload: Record<string, unknown>): Promise<unknown> => {
      if (kind === 'install') {
        return installPackage(String(payload.spec ?? ''), isEnterpriseEdition(), {
          notApproved: (name) => t('pip_not_approved', { name }),
          title: (name) => t('pip_confirm_title', { name }),
          body: t('pip_confirm_body'),
          approve: t('packages_add'),
        });
      }
      if (kind === 'input') {
        return new Promise((resolve, reject) => setAsking({
          id: cell.id,
          prompt: String(payload.prompt ?? ''),
          answer: (text) => { setAsking(null); resolve({ text }); },
          cancel: () => { setAsking(null); reject(new Error(t('stopped'))); },
        }));
      }
      return bridge(kind, payload);
    };
  }, [bridgeFor, t]);

  const restartPython = useCallback(() => {
    py.restart();
    setControls({});
    setAsking(null);
  }, [py]);

  /** A control being handled: a cell waits for it, since Python does one thing at a time. */
  const controlRun = useRef<Promise<unknown> | null>(null);
  const controlNext = useRef(new Map<string, { cell: Cell; value: unknown }>());
  const stopAsked = useRef(false);

  const runCell = useCallback(async (cell: Cell): Promise<boolean> => {
    if (cell.type !== 'sql' && cell.type !== 'python') return true;
    const [applied] = substituteParameters([cell], paramValues, notebookSettings.parameters);
    const execCell = applied ?? cell;
    if (!execCell.source.trim()) return true;
    const controller = new AbortController();
    abortRef.current = controller;
    runningKind.current = cell.type;
    stopAsked.current = false;
    setRunningId(cell.id);
    const ranAt = new Date().toISOString();
    let output: CellOutput;
    try {
      if (cell.type === 'sql') {
        if (!execCell.data_source_id) throw new Error(t('choose_data_first'));
        const started = performance.now();
        const res = await enhancedDataService.executeMultiEngineQuery(execCell.source, execCell.data_source_id!, undefined, true, controller.signal, projectId);
        if (controller.signal.aborted) throw new Error(t('stopped'));
        if (!res.success) throw new Error(res.error || t('query_failed'));
        const columns = ((res.columns || []) as Array<string | { name: string }>).map((c) => (typeof c === 'string' ? c : c.name));
        const cols = columns.length ? columns : Object.keys((res.data?.[0] as Record<string, unknown>) || {});
        const rows = toRows(res.data || [], cols);
        const rowCount = res.row_count || rows.length;
        if (cell.name) {
          results.current.set(cell.name, { columns: cols, rows, row_count: rowCount, version: Date.now() });
          setResultsTick((n) => n + 1);
        }
        output = { kind: 'table', columns: cols, rows: rows.slice(0, OUTPUT_ROWS), row_count: rowCount, ...(res.row_cap ? { row_cap: res.row_cap } : {}), ran_at: ranAt, duration_ms: Math.round(performance.now() - started) };
      } else {
        const inputs: Record<string, Result> = {};
        results.current.forEach((v, k) => { inputs[k] = v; });
        await controlRun.current;
        const load = loaderFor(cell, controller.signal);
        const out = await py.run(execCell.source, inputs, { sources: pySources, load }, (text) => setLiveText({ id: cell.id, text }));
        setLiveImages((prev) => ({ ...prev, [cell.id]: out.images }));
        setControls((prev) => ({ ...prev, [cell.id]: out.controls ?? [] }));
        output = pythonOutput(out, ranAt);
      }
      patchCell(cell.id, { output });
      return true;
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      const text = controller.signal.aborted ? t(cell.type === 'python' && raw.includes('KeyboardInterrupt') ? 'stopped_kept' : 'stopped') : cell.type === 'python' ? cleanTraceback(raw) : raw;
      patchCell(cell.id, { output: { kind: 'error', text, ran_at: ranAt } });
      return false;
    } finally {
      execSeq.current += 1;
      const n = execSeq.current;
      setExecCounts((prev) => ({ ...prev, [cell.id]: n }));
      setRanSig((prev) => ({ ...prev, [cell.id]: signature(cell) }));
      abortRef.current = null;
      runningKind.current = null;
      setRunningId(null);
      setLiveText(null);
      setAsking(null);
    }
  }, [loaderFor, notebookSettings.parameters, paramValues, patchCell, projectId, py, pySources, t]);

  /** Stop what's running. A query is cancelled and Python is interrupted, keeping its variables; asking again (some
   * library calls can't be interrupted) restarts Python. */
  const stop = useCallback(() => {
    stopRef.current = true;
    abortRef.current?.abort();
    asking?.cancel();
    if (runningKind.current !== 'python') return;
    if (stopAsked.current || !py.interrupt()) {
      restartPython();
      message.info(t('python_stopped'));
      return;
    }
    stopAsked.current = true;
    window.setTimeout(() => {
      if (stopAsked.current && runningKind.current === 'python') message.info(t('python_stop_slow'));
    }, 4000);
  }, [asking, message, py, restartPython, t]);

  /** A control moved: its Python runs, the newest value of each control first come, first served. */
  const moveControl = useCallback((cell: Cell, id: string, value: unknown) => {
    setControls((prev) => ({ ...prev, [cell.id]: (prev[cell.id] ?? []).map((c) => withValue(c, id, value)) }));
    controlNext.current.set(id, { cell, value });
    if (controlRun.current) return;
    const work = async () => {
      for (;;) {
        const next = controlNext.current.entries().next().value;
        if (!next) return;
        const [widget, { cell: from, value: to }] = next;
        controlNext.current.delete(widget);
        const roots = (controlsRef.current[from.id] ?? []).map((c) => c.root ?? c.id);
        const controller = new AbortController();
        // Quick handlers don't flash the cell as running; a long one shows Stop.
        const slow = window.setTimeout(() => {
          runningKind.current = 'python';
          abortRef.current = controller;
          stopAsked.current = false;
          setRunningId(from.id);
        }, 800);
        const ranAt = new Date().toISOString();
        try {
          const out = await py.moveControl(widget, to, roots, loaderFor(from, controller.signal), (text) => setLiveText({ id: from.id, text }));
          // Values the handlers changed show, except where the person has already moved on.
          setControls((prev) => ({ ...prev, [from.id]: [...controlNext.current].reduce((list, [w, n]) => list.map((c) => withValue(c, w, n.value)), out.controls ?? []) }));
          if (out.stdout || out.html || out.images.length) {
            setLiveImages((prev) => ({ ...prev, [from.id]: out.images }));
            patchCell(from.id, { output: pythonOutput(out, ranAt) });
          }
        } catch (err) {
          const raw = err instanceof Error ? err.message : String(err);
          patchCell(from.id, { output: { kind: 'error', text: controller.signal.aborted ? t('stopped') : cleanTraceback(raw), ran_at: ranAt } });
          controlNext.current.clear();
        } finally {
          window.clearTimeout(slow);
          if (abortRef.current === controller) {
            abortRef.current = null;
            runningKind.current = null;
            setRunningId(null);
          }
          setLiveText(null);
        }
      }
    };
    controlRun.current = work().finally(() => { controlRun.current = null; });
  }, [loaderFor, patchCell, py, t]);

  const runMany = useCallback(async (list: Cell[]) => {
    stopRef.current = false;
    setRunningAll(true);
    try {
      for (const c of list) {
        if (stopRef.current) break;
        const ok = await runCell(cellsRef.current.find((x) => x.id === c.id) ?? c);
        if (!ok) {
          if (!stopRef.current) message.warning(t('run_all_stopped'));
          break;
        }
      }
    } finally {
      setRunningAll(false);
    }
  }, [message, runCell, t]);

  const focusCell = useCallback((id: string) => {
    const handle = editors.current.get(id);
    if (handle) handle.focus();
    else pendingFocus.current = id;
  }, []);

  /** Shift+Enter: run, then move to the next code cell, adding one at the end like Jupyter. */
  const runAndAdvance = useCallback(async (cell: Cell) => {
    stopRef.current = false;
    const ok = await runCell(cell);
    if (!ok) return;
    const list = cellsRef.current;
    const index = list.findIndex((c) => c.id === cell.id);
    const next = list.slice(index + 1).find((c) => c.type === 'sql' || c.type === 'python');
    if (next) focusCell(next.id);
    else if (!readOnly) addCell(cell.type, index);
  }, [addCell, focusCell, readOnly, runCell]);

  const runAll = () => runMany(cellsRef.current);
  /** A clean start: Python's variables cleared, then every cell in order. */
  const restartAndRunAll = async () => {
    restartPython();
    await runMany(cellsRef.current);
  };

  // ── Cells as blocks: copy, paste, split, merge ──
  const copiedCell = useRef<Cell | null>(null);
  const copyCell = (id: string) => {
    copiedCell.current = cellsRef.current.find((c) => c.id === id) ?? null;
  };
  const pasteCell = (afterIndex: number) => {
    const from = copiedCell.current;
    if (!from) return;
    const { id: _id, output: _output, name, ...rest } = from;
    setSelectedId(addCell(from.type, afterIndex, { ...rest, name: from.type === 'sql' && name ? nextResultName(cellsRef.current, 'q') : null }));
  };
  const splitCell = (id: string) => {
    const index = cellsRef.current.findIndex((c) => c.id === id);
    const cell = cellsRef.current[index];
    const offset = editors.current.get(id)?.offset?.();
    if (!cell || offset == null || offset <= 0 || offset >= cell.source.length) return;
    patchCell(id, { source: cell.source.slice(0, offset).replace(/\n+$/, ''), output: null });
    addCell(cell.type, index, { source: cell.source.slice(offset).replace(/^\n+/, ''), data_source_id: cell.data_source_id ?? null });
  };
  const canMerge = (index: number) => {
    const [a, b] = [cells[index], cells[index + 1]];
    return Boolean(a && b && a.type === b.type && (a.type === 'python' || a.type === 'markdown' || (a.type === 'sql' && a.data_source_id === b.data_source_id)));
  };
  const mergeBelow = (index: number) => {
    const [a, b] = [cellsRef.current[index], cellsRef.current[index + 1]];
    if (!a || !b || !canMerge(index)) return;
    const gap = a.type === 'markdown' ? '\n\n' : a.type === 'sql' ? ';\n\n' : '\n\n';
    patchCell(a.id, { source: `${a.type === 'sql' ? a.source.replace(/;\s*$/, '') : a.source}${gap}${b.source}`, output: null });
    setCells((prev) => prev.filter((c) => c.id !== b.id));
  };

  // ── Keyboard: Jupyter's command mode (a cell is selected, nothing is being typed) ──
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const selectCell = useCallback((id: string | null) => {
    setSelectedId(id);
    if (id) document.querySelector(`[data-cell-id="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, []);

  const changeType = useCallback((id: string, type: CellType) => {
    const list = cellsRef.current;
    const cell = list.find((c) => c.id === id);
    if (!cell || cell.type === type || cell.type === 'chart' || cell.type === 'pivot') return;
    const lastSql = list.slice(0, list.indexOf(cell)).reverse().find((c) => c.type === 'sql' && c.data_source_id);
    patchCell(id, {
      type,
      output: null,
      name: type === 'sql' ? cell.name || nextResultName(list, 'q') : null,
      data_source_id: type === 'sql' ? cell.data_source_id ?? lastSql?.data_source_id ?? null : null,
    });
  }, [patchCell]);

  const handleSlashBlock = useCallback((cellId: string, index: number, type: CellType) => {
    const cell = cellsRef.current.find((c) => c.id === cellId);
    if (!cell || cell.type !== 'markdown') return;
    const slashOnly = activeSlashLine(cell.source) !== null;
    if (type === 'markdown') {
      patchCell(cellId, { source: '' });
      return;
    }
    if ((type === 'sql' || type === 'python') && slashOnly) {
      changeType(cellId, type);
      patchCell(cellId, { source: '' });
      focusCell(cellId);
      return;
    }
    if (slashOnly) {
      removeCell(cellId);
      const id = addCell(type, Math.max(0, index - 1));
      setSelectedId(id);
      return;
    }
    const id = addCell(type, index);
    setSelectedId(id);
  }, [addCell, changeType, focusCell, patchCell, removeCell]);

  const openHistory = useCallback(async () => {
    if (saveState === 'dirty') await saveNow();
    setHistoryOpen(true);
  }, [saveNow, saveState]);

  const runInsert = useCallback(async (cell: Cell) => {
    stopRef.current = false;
    await runCell(cell);
    if (!readOnly) addCell(cell.type === 'sql' || cell.type === 'python' ? cell.type : 'python', cellsRef.current.findIndex((c) => c.id === cell.id));
  }, [addCell, readOnly, runCell]);

  const keyState = useRef({ last: '', at: 0 });
  const keyActions = useRef<(e: KeyboardEvent) => void>(() => undefined);
  keyActions.current = (e: KeyboardEvent) => {
    const mod = e.metaKey || e.ctrlKey;
    if (ai.available && isInlineAskShortcut(e)) {
      const here = (e.target as HTMLElement | null)?.closest?.('[data-cell-id]')?.getAttribute('data-cell-id');
      const id = here || selectedId;
      if (id) {
        e.preventDefault();
        setInlineAskCell(id);
      }
      return;
    }
    if (mod && e.shiftKey && e.key === 'Enter') {
      e.preventDefault();
      if (!(runningAll || runningId !== null)) void runAll();
      return;
    }
    if (mod && (e.key === 's' || e.key === 'S')) {
      e.preventDefault();
      void saveNow();
      return;
    }
    const target = e.target as HTMLElement | null;
    const typing = !!target && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) || !!target.closest('.monaco-editor, .ant-select, .ant-modal, .ant-dropdown, .ant-popover'));
    if (typing || mod || e.altKey) return;
    const list = cellsRef.current;
    const index = list.findIndex((c) => c.id === selectedId);
    const cell = index >= 0 ? list[index] : null;
    const twice = (k: string) => {
      const now = Date.now();
      const hit = keyState.current.last === k && now - keyState.current.at < 600;
      keyState.current = { last: hit ? '' : k, at: now };
      return hit;
    };
    const go = (delta: number) => {
      const next = list[Math.max(0, Math.min(list.length - 1, (index < 0 ? 0 : index) + delta))];
      if (next) selectCell(next.id);
    };
    switch (e.key) {
      case 'ArrowDown': case 'j': e.preventDefault(); go(1); return;
      case 'ArrowUp': case 'k': e.preventDefault(); go(-1); return;
      case 'Enter':
        if (cell) { e.preventDefault(); if (e.shiftKey) void runAndAdvance(cell); else focusCell(cell.id); }
        return;
      case 'h': case '?': e.preventDefault(); setShortcutsOpen(true); return;
      case 'i': case 'I': if (twice('i')) stop(); return;
      case '0': if (twice('0')) { restartPython(); message.info(t('python_restarted')); } return;
    }
    if (readOnly) return;
    switch (e.key) {
      case 'a': case 'b': {
        e.preventDefault();
        const type = cell && (cell.type === 'sql' || cell.type === 'python' || cell.type === 'markdown') ? cell.type : 'python';
        const id = addCell(type, e.key === 'a' ? index - 1 : (index < 0 ? list.length - 1 : index));
        setSelectedId(id);
        return;
      }
      case 'd': if (cell && twice('d')) { const next = list[index + 1] ?? list[index - 1]; removeCell(cell.id); setSelectedId(next?.id ?? null); } return;
      case 'z': undoDelete(); return;
      case 'c': if (cell) copyCell(cell.id); return;
      case 'x': if (cell) { copyCell(cell.id); const next = list[index + 1] ?? list[index - 1]; removeCell(cell.id); setSelectedId(next?.id ?? null); } return;
      case 'v': pasteCell(index < 0 ? list.length - 1 : index); return;
      case 'M': if (e.shiftKey && cell) mergeBelow(index); return;
      case 'o': if (cell) patchCell(cell.id, { output_hidden: !cell.output_hidden }); return;
      case 'y': if (cell) changeType(cell.id, 'python'); return;
      case 'm': if (cell) changeType(cell.id, 'markdown'); return;
      case 'q': if (cell) changeType(cell.id, 'sql'); return;
    }
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyActions.current(e);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const askAi = useCallback(async (cell: Cell, prompt: string) => {
    const index = cellsRef.current.findIndex((c) => c.id === cell.id);
    const context = cellsRef.current.slice(0, index).reverse().find((c) => c.type === 'sql' && c.data_source_id);
    const dataSourceId = cell.data_source_id || context?.data_source_id;
    // Python runs in the browser on the DataFrames the notebook already has (SQL results and
    // frames made in Python) — the server writes code for exactly those, not a connection.
    const frames =
      cell.type === 'python'
        ? [
            ...Array.from(results.current.entries()).map(([name, f]) => ({ name, columns: f.columns, rows: f.row_count })),
            ...py.frames
              .filter((f) => !results.current.has(f.name))
              .map((f) => ({ name: f.name, columns: f.columns, rows: f.rows })),
          ]
        : undefined;
    if (cell.type === 'sql' && !dataSourceId) {
      message.warning(t('choose_data_first'));
      return;
    }
    // Python can also load tables itself (aicser.table / aicser.sql): tell the AI which source
    // and tables are at hand, as the Data panel shows them.
    let source: { name: string; tables: Array<{ name: string; columns: string[] }> } | undefined;
    const pySourceId = dataSourceId || sidebarSourceRef.current;
    if (cell.type === 'python' && pySourceId) {
      const schema = await schemaFor(pySourceId).catch(() => null);
      const name = pySources.find((x) => x.id === pySourceId)?.name;
      if (name && schema) {
        source = {
          name,
          tables: (schema.tables ?? []).slice(0, 40).map((tb) => ({ name: tableName(tb), columns: (tb.columns ?? []).slice(0, 40).map((c) => c.name) })),
        };
      }
    }
    // …and the approved models and saved decisions it can use (Enterprise).
    let assets: { models: unknown[]; decisions: unknown[] } | undefined;
    if (cell.type === 'python' && isEnterpriseEdition()) {
      const scope = projectId ? `?project_id=${encodeURIComponent(String(projectId))}` : '';
      const [m, d] = await Promise.all([
        fetchApi<{ items?: Array<Record<string, unknown>> }>(`/api/models${scope}`).catch(() => ({ items: [] })),
        fetchApi<{ definitions?: Array<Record<string, unknown>> }>(`/api/ai-decisions/definitions${scope}`).catch(() => ({ definitions: [] })),
      ]);
      assets = {
        models: (m.items || []).filter((x) => x.production).slice(0, 30)
          .map((x) => ({ name: x.name, task: x.task, predicts: x.output_column, inputs: x.features })),
        decisions: (d.definitions || []).slice(0, 30).map((x) => ({ name: x.name, type: x.question_type, instructions: x.instructions })),
      };
    }
    try {
      const res = await fetchApi<{ success: boolean; code?: string; error?: string }>('/api/ai/query-editor/generate-code', {
        method: 'POST',
        body: JSON.stringify(
          cell.type === 'sql'
            ? { query: prompt, data_source_id: dataSourceId, language: 'sql', current_sql: cell.source || undefined }
            : { query: prompt, language: 'python', frames, source, ...assets, current_code: cell.source || undefined, data_source_id: dataSourceId || undefined },
        ),
      });
      if (!res.success || !res.code) throw new Error(res.error || t('ai_failed'));
      const before = cellsRef.current.find((c) => c.id === cell.id)?.source ?? cell.source;
      patchCell(cell.id, { source: res.code.trim() });
      // The AI's code replaces the cell's; one click puts the previous code back.
      if (before.trim()) {
        const key = `nb-ai-${cell.id}`;
        message.success({
          key,
          duration: 8,
          content: (
            <span>
              {t('ai_code_applied')}{' '}
              <AicserUiInline>
                <Button variant="link" size="sm" onClick={() => { patchCell(cell.id, { source: before }); message.destroy(key); }}>{t('undo')}</Button>
              </AicserUiInline>
            </span>
          ),
        });
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('ai_failed'));
    }
  }, [message, patchCell, pySources, t, py.frames]);

  // Everything a chart or "save as dataset" can use: query results and Python DataFrames.
  const resultInfos: ResultInfo[] = useMemo(() => {
    const seen = new Map<string, ResultInfo>();
    for (const c of cells) {
      if (c.type === 'sql' && c.name) {
        const live = results.current.get(c.name);
        if (live) seen.set(c.name, { name: c.name, columns: live.columns, rows: live.row_count });
        else if (c.output?.columns) seen.set(c.name, { name: c.name, columns: c.output.columns, rows: c.output.row_count });
      }
    }
    for (const f of py.frames) if (!seen.has(f.name)) seen.set(f.name, { name: f.name, columns: f.columns, rows: f.rows });
    const all = Array.from(seen.values());
    // Python cells suggest these DataFrames and their columns (pythonCompletion.ts).
    setNotebookFrames(all);
    return all;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cells, py.frames, resultsTick]);

  // A run's outputs (scheduled or "Run now") shown in the cells, as if run here.
  const showRun = useCallback(async (runId: string) => {
    if (!nb) return;
    try {
      const run = await notebookRuns.run(nb.id, runId);
      let shown = 0;
      for (const [cellId, output] of Object.entries(run.outputs || {})) {
        if (cellsRef.current.some((c) => c.id === cellId)) {
          patchCell(cellId, { output: output as CellOutput });
          shown += 1;
        }
      }
      setScheduleOpen(false);
      const when = run.finished_at ? new Date(run.finished_at).toLocaleString() : '';
      if (run.status === 'failed') message.warning(t('run_results_failed', { when, error: run.error ?? '' }));
      else message.success(t('run_results_shown', { n: shown, when }));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('schedule_load_failed'));
    }
  }, [message, nb, patchCell, t]);

  // Opened from a notification ("Open results"): show that run once, then tidy the address.
  const runParam = searchParams?.get('run');
  useEffect(() => {
    if (!nb || !runParam || !isEnterpriseEdition()) return;
    void showRun(runParam);
    router.replace(`/notebooks/${nb.id}`);
  }, [nb, runParam, showRun, router]);

  // AI suggestions as you type: on by default where AI is available; each viewer can turn them off.
  const [inlineOn, setInlineOn] = useState(() => {
    try {
      return window.localStorage.getItem(INLINE_AI_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const [sideSourceInfo, setSideSourceInfo] = useState<InlineRequest['source']>();
  const inlineEnabled = ai.available && inlineOn && !readOnly;
  useEffect(() => {
    if (!inlineEnabled) {
      configureInlineAi(null);
      return;
    }
    configureInlineAi(
      async (body, signal) => (await fetchApi<{ completion?: string }>('/api/ai/notebook/complete', {
        method: 'POST', body: JSON.stringify(body), signal,
      })).completion || '',
      { frames: resultInfos.map((r) => ({ name: r.name, columns: r.columns, rows: r.rows })), source: sideSourceInfo },
    );
  }, [inlineEnabled, resultInfos, sideSourceInfo]);
  useEffect(() => () => configureInlineAi(null), []);

  // Charts from Python DataFrames fetch their rows from the Python session.
  useEffect(() => {
    for (const c of cells) {
      const from = c.type === 'chart' || c.type === 'pivot' ? c.chart?.from : undefined;
      if (!from || resultFor(from) || chartFrames[`${c.id}:${from}`]) continue;
      if (!py.frames.some((f) => f.name === from)) continue;
      void py.getFrame(from, 50000).then((frame) => setChartFrames((prev) => ({ ...prev, [`${c.id}:${from}`]: frame }))).catch(() => undefined);
    }
  }, [cells, py, resultFor, chartFrames]);

  const exportIpynb = async (outputs: boolean) => {
    if (!nb) return;
    if (outputs && saveState === 'dirty') await saveNow(); // the file is made from what's saved
    const doc = await notebookService.exportIpynb(nb.id, outputs);
    download(`${safeFileName(title)}.ipynb`, JSON.stringify(doc, null, 1), 'application/x-ipynb+json');
  };

  /** A chart's first look: sensible axes picked from the data, not the first two columns. */
  const pickChartSource = useCallback(async (cellId: string, from: string) => {
    const current = cellsRef.current.find((c) => c.id === cellId);
    const isPivot = current?.type === 'pivot';
    patchCell(cellId, { chart: isPivot ? { from, rows: [], columns: [], values: [] } : { ...(current?.chart || {}), from, x: undefined, y: [], series: null } });
    let frame = resultFor(from);
    if (!frame && py.frames.some((f) => f.name === from)) {
      frame = await py.getFrame(from, 50000).catch(() => null);
      if (frame) setChartFrames((prev) => ({ ...prev, [`${cellId}:${from}`]: frame! }));
    }
    if (!frame) return;
    const now = cellsRef.current.find((c) => c.id === cellId);
    if (now?.chart?.from !== from) return;
    patchCell(cellId, { chart: { ...now.chart, ...(isPivot ? suggestPivot(frame.columns, frame.rows) : suggestChart(frame.columns, frame.rows)) } });
  }, [patchCell, py, resultFor]);

  // A chart pointed at a result before it ran (e.g. from a template) gets its axes once the data arrives.
  useEffect(() => {
    for (const c of cells) {
      const spec = c.type === 'chart' || c.type === 'pivot' ? c.chart : null;
      if (!spec?.from || readOnly) continue;
      if (c.type === 'chart' ? spec.x || spec.y?.length : spec.rows?.length || spec.columns?.length) continue;
      const frame = resultFor(spec.from) ?? chartFrames[`${c.id}:${spec.from}`];
      if (!frame?.columns.length) continue;
      if (c.type === 'pivot') {
        const suggestion = suggestPivot(frame.columns, frame.rows);
        if (suggestion.rows?.length || suggestion.columns?.length) patchCell(c.id, { chart: { ...spec, ...suggestion } });
        continue;
      }
      const suggestion = suggestChart(frame.columns, frame.rows);
      if (suggestion.x || suggestion.y?.length) patchCell(c.id, { chart: { ...spec, ...suggestion } });
    }
  }, [cells, chartFrames, patchCell, readOnly, resultFor]);

  const outputAction = useCallback(async (cell: Cell, action: OutputAction) => {
    const out = cell.output;
    const frame = (cell.type === 'sql' && cell.name ? resultFor(cell.name) : null)
      ?? (out?.columns ? { columns: out.columns, rows: (out.rows ?? []) as unknown[][] } : null);
    if (!frame) return;
    const index = cellsRef.current.findIndex((c) => c.id === cell.id);
    if (action === 'chart' && cell.name) {
      addCell('chart', index, { chart: { from: cell.name, ...suggestChart(frame.columns, frame.rows) } });
    } else if (action === 'pivot' && cell.name) {
      addCell('pivot', index, { chart: { from: cell.name, ...suggestPivot(frame.columns, frame.rows) } });
    } else if (action === 'save') {
      const name = cell.type === 'sql' && cell.name ? cell.name : resultInfos[resultInfos.length - 1]?.name;
      setSaveFrom(name);
      setSaveName(`${title} ${name ?? ''}`.trim());
      setSaveOpen(true);
    } else if (action === 'workbook') {
      // A query result opens live (re-run as whoever opens it); a Python result as a snapshot.
      const sql = cell.type === 'sql' && cell.data_source_id ? cell : null;
      try {
        const id = await openAsWorkbook({
          title: `${title} ${cell.name ?? ''}`.trim(),
          projectId: projectId ? String(projectId) : null,
          columns: frame.columns,
          rows: frame.rows,
          rangeName: cell.name || undefined,
          live: sql ? { dataSourceId: sql.data_source_id!, sql: sql.source, sourceName: dataSources.find((d) => String(d.id) === sql.data_source_id)?.name } : undefined,
        });
        if (saveState === 'dirty') await saveNow();
        router.push(`/sheets/${id}`);
      } catch (err) {
        message.error(err instanceof Error ? err.message : t('sheet_failed'));
      }
    } else if (action === 'csv') {
      download(`${safeFileName(`${title} ${cell.name ?? ''}`)}.csv`, `\ufeff${toCsv(frame.columns, frame.rows)}`, 'text/csv;charset=utf-8');
    } else if (action === 'copy') {
      try {
        await navigator.clipboard.writeText(toTsv(frame.columns, frame.rows.slice(0, 5000)));
        message.success(t('copied_rows', { n: Math.min(frame.rows.length, 5000) }));
      } catch {
        message.error(t('copy_failed'));
      }
    }
  }, [addCell, dataSources, message, projectId, resultFor, resultInfos, router, saveNow, saveState, t, title]);

  const insertIntoCell = useCallback((text: string, meta?: { kind: 'table' | 'column' | 'result'; sourceId?: string | null }) => {
    const list = cellsRef.current;
    const target = (focusedId && editors.current.has(focusedId) ? focusedId : null)
      ?? [...list].reverse().find((c) => (c.type === 'sql' || c.type === 'python') && editors.current.has(c.id))?.id;
    const handle = target ? editors.current.get(target) : null;
    if (!handle || !target) {
      message.info(t('insert_needs_cell'));
      return;
    }
    const cell = list.find((c) => c.id === target);
    // A table picked while writing Python types the call that loads it, named for its source.
    if (cell?.type === 'python' && meta?.kind === 'table' && meta.sourceId && !readOnly) {
      const base = text.split('.').pop()!.replace(/"/g, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30) || 'data';
      const name = /^[a-z_]/.test(base) ? base : `t_${base}`;
      const src = pySources.find((s) => s.id === meta.sourceId);
      const sameName = src ? pySources.filter((s) => s.name.trim().toLowerCase() === src.name.trim().toLowerCase()).length : 0;
      const ref = src && sameName === 1 ? src.name : meta.sourceId;
      handle.insert(`${name} = aicser.table(${JSON.stringify(text.replace(/"/g, ''))}, source=${JSON.stringify(ref)})\n`);
      return;
    }
    handle.insert(text);
  }, [focusedId, message, pySources, readOnly, t]);

  /** Types Python into the Python cell being edited, else the last one. */
  const insertPython = (text: string) => {
    const python = cellsRef.current.filter((c) => c.type === 'python' && editors.current.has(c.id));
    const target = python.find((c) => c.id === focusedId) ?? python[python.length - 1];
    if (target) editors.current.get(target.id)!.insert(text);
    else if (!readOnly) addCell('python', insertAfterIndex, { source: text });
  };
  const tell = (work: Promise<unknown>) => {
    work.catch((err) => message.error(err instanceof Error ? err.message : t('files_failed')));
  };
  const downloadFile = async (f: NotebookFileRow) => {
    const url = URL.createObjectURL(await files.bytes(f));
    const a = document.createElement('a');
    a.href = url;
    a.download = f.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  const toggleSidebar = (open: boolean) => {
    setSidebarOpen(open);
    try {
      window.localStorage.setItem(SIDEBAR_KEY, open ? '1' : '0');
    } catch {
      /* per-viewer convenience only */
    }
  };

  const saveDataset = async () => {
    if (!saveFrom) return;
    setSavingDataset(true);
    try {
      const frame = resultFor(saveFrom) ?? (await py.getFrame(saveFrom, 200000));
      const upstream = cellsRef.current.filter((c) => c.type === 'sql' && c.data_source_id).map((c) => String(c.data_source_id));
      const res = await notebookService.saveDataset(
        saveName.trim() || saveFrom,
        frame.columns,
        frame.rows,
        projectId ? String(projectId) : null,
        { notebookId: nb?.id, upstreamDataSourceIds: [...new Set(upstream)] },
      );
      setSaveOpen(false);
      message.success(
        <span>
          {t('dataset_saved')}{' '}
          {res.data_source?.id ? <a href={`/data/sources/${res.data_source.id}`}>{t('open_dataset')}</a> : null}
        </span>,
      );
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('dataset_failed'));
    } finally {
      setSavingDataset(false);
    }
  };

  const exportReport = async (format: 'html' | 'pdf', includeCode: boolean) => {
    const charts: Record<string, { light: string; dark?: string }> = {};
    for (const c of cellsRef.current) {
      if (c.type !== 'chart') continue;
      const el = document.querySelector(`[data-cell-id="${c.id}"] .nb-chart-canvas`);
      const light = await chartImage(el, 'light').catch(() => null);
      // PDFs print in light only, so only the web page needs the dark version.
      const dark = format === 'html' ? await chartImage(el, 'dark').catch(() => null) : null;
      if (light) charts[c.id] = { light, ...(dark ? { dark } : {}) };
    }
    const pivots: Record<string, { columns: string[]; rows: unknown[][] }> = {};
    for (const c of cellsRef.current) {
      if (c.type !== 'pivot' || !c.chart?.from) continue;
      const frame = resultFor(c.chart.from) ?? chartFrames[`${c.id}:${c.chart.from}`];
      if (frame && (c.chart.rows?.length || c.chart.columns?.length)) pivots[c.id] = pivotGrid(pivot(frame.columns, frame.rows, c.chart), t('pivot_total'));
    }
    const html = await notebookHtml(cellsRef.current, {
      title: title || t('untitled'),
      includeCode,
      charts,
      pivots,
      images: liveImages,
      labels: {
        exportedOn: t('exported_on', { date: new Date().toLocaleString() }),
        rowsShown: (shown, total) => t('rows_shown', { shown, total }),
      },
    });
    if (format === 'html') download(`${safeFileName(title)}.html`, html, 'text/html;charset=utf-8');
    else await printHtml(html);
  };

  const onExport = async (key: string) => {
    try {
      if (key.startsWith('ipynb')) await exportIpynb(key === 'ipynb-outputs');
      else await exportReport(key.startsWith('pdf') ? 'pdf' : 'html', key.endsWith('-code'));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('export_failed'));
    }
  };

  const setVisibility = async (visibility: 'private' | 'project' | 'project_edit') => {
    if (!nb) return;
    try {
      const saved = await notebookService.update(nb.id, { visibility, version: versionRef.current });
      versionRef.current = saved.version;
      setNb({ ...nb, visibility: saved.visibility, version: saved.version });
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('save_error'));
    }
  };

  const clearOutputs = () => {
    setCells((prev) => prev.map((c) => (c.output ? { ...c, output: null } : c)));
    setLiveImages({});
    setRanSig({});
    setExecCounts({});
    markDirty();
  };

  // The sidebar shows the data of the cell being edited, else the notebook's first source.
  const focused = cells.find((c) => c.id === focusedId);
  const sidebarSource = sideSource
    ?? (focused?.type === 'sql' ? focused.data_source_id : null)
    ?? cells.find((c) => c.type === 'sql' && c.data_source_id)?.data_source_id
    ?? null;
  sidebarSourceRef.current = sidebarSource;
  // How comment threads name the cell they're on: its position, type and result name.
  const cellLabel = useCallback((id: string) => {
    const i = cells.findIndex((c) => c.id === id);
    if (i < 0) return undefined;
    const c = cells[i];
    return `${t('cell_n', { n: i + 1 })} · ${t(`type_${c.type}`)}${c.name ? ` · ${c.name}` : ''}`;
  }, [cells, t]);
  const sideSourceName = pySources.find((x) => x.id === sidebarSource)?.name;
  const inlineAskScope = (() => {
    const c = cells.find((x) => x.id === inlineAskCell);
    return c?.name || (c ? t('cell_n', { n: cells.indexOf(c) + 1 }) : '');
  })();
  useEffect(() => {
    if (!sidebarSource || !sideSourceName) {
      setSideSourceInfo(undefined);
      return;
    }
    let live = true;
    void schemaFor(sidebarSource).then((schema) => {
      if (!live || !schema) return;
      setSideSourceInfo({
        name: sideSourceName,
        tables: (schema.tables ?? []).slice(0, 40).map((tb) => ({ name: tableName(tb), columns: (tb.columns ?? []).slice(0, 40).map((c) => c.name) })),
      });
    }).catch(() => undefined);
    return () => { live = false; };
  }, [sidebarSource, sideSourceName]);
  const sourceOptions = useMemo(() => dataSources.map((d) => ({ value: String(d.id), label: d.name })), [dataSources]);
  const insertAfterIndex = useMemo(() => {
    if (!selectedId) return Math.max(cells.length - 1, -1);
    const i = cells.findIndex((c) => c.id === selectedId);
    return i >= 0 ? i : Math.max(cells.length - 1, -1);
  }, [cells, selectedId]);
  const notebookOutline = useMemo(() => outlineFromCells(cells), [cells]);
  const busy = runningAll || runningId !== null;

  const onMore = async (key: string) => {
    if (!nb) return;
    if (key === 'restart') restartPython();
    if (key === 'clear') clearOutputs();
    if (key === 'shortcuts') setShortcutsOpen(true);
    if (key === 'schedule') {
      if (saveState === 'dirty') await saveNow(); // runs use the saved notebook
      setScheduleOpen(true);
    }
    if (key === 'governance') {
      setGovernanceOpen(true);
      return;
    }
    if (key === 'history') {
      // Save pending edits first so the history and "now" agree.
      if (saveState === 'dirty') await saveNow();
      setHistoryOpen(true);
    }
    if (key === 'inline_ai') {
      setInlineOn((on) => {
        try {
          window.localStorage.setItem(INLINE_AI_KEY, on ? '0' : '1');
        } catch {
          /* per-viewer convenience only */
        }
        return !on;
      });
    }
    if (key === 'dataset') {
      setSaveFrom(resultInfos[resultInfos.length - 1]?.name);
      setSaveName(title);
      setSaveOpen(true);
    }
    if (key === 'restart_run') {
      await restartAndRunAll();
      return;
    }
    if (key === 'duplicate') {
      const copy = await notebookService.duplicate(nb.id);
      router.push(`/notebooks/${copy.id}`);
    }
    if (key === 'delete') {
      await notebookService.remove(nb.id);
      router.push(`/notebooks?deleted=${nb.id}`);
    }
  };

  const caretOf = useCallback(() => {
    const id = focusedId;
    return (id && document.querySelector(`[data-cell-id="${id}"]`)) || document.querySelector('[data-cell-id]');
  }, [focusedId]);

  if (loadError) return (
    <AicserUi>
      <Alert variant="destructive" title={loadError} action={<Button onClick={() => router.push('/notebooks')}>{t('back')}</Button>} />
    </AicserUi>
  );
  if (!nb) return <AicserUi><div className="nb-loading"><Spinner /></div></AicserUi>;

  const saveLabel = { saved: t('saved'), dirty: t('unsaved'), saving: t('saving'), conflict: t('conflict_short'), error: t('save_error') }[saveState];
  const pyLabel = { off: null, starting: t('python_starting'), ready: t('python_ready'), busy: t('python_busy'), failed: t('python_failed') }[py.status];

  const saveTone = saveState === 'error' || saveState === 'conflict' ? 'danger' : 'ok';

  return (
    <AicserUi>
    <AicserCaret active={aicserWorking} target={caretOf} />
    <div className="nb-editor">
      <div className="nb-head">
      <DocumentToolbar
        fileType="notebook"
        fileId={nb.id}
        onBack={() => router.push('/notebooks')}
        backLabel={t('back')}
        title={title}
        titleReadOnly={readOnly}
        titleAriaLabel={t('title_label')}
        titlePlaceholder={t('untitled')}
        onTitleChange={(v) => { setTitle(v); markDirty(); }}
        onTitleBlur={() => { if (!title.trim() && nb) { setTitle(nb.title || t('untitled')); markDirty(); } }}
        saveLabel={readOnly ? undefined : saveLabel}
        saveTone={saveTone}
        saveTooltip={saveState === 'error' ? saveProblem || t('save_retrying') : undefined}
        viewOnly={readOnly}
        viewOnlyLabel={t('view_only')}
        actions={(
          <>
            {nb.is_owner ? (
              <Popover>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <PopoverTrigger asChild>
                      <Button variant="outline" aria-label={t('share')}><Share2 /></Button>
                    </PopoverTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{t('share')}</TooltipContent>
                </Tooltip>
                <PopoverContent side="bottom" align="end" className="w-80">
                  <p className="m-0 font-medium">{t('share_title')}</p>
                  <div className="nb-share">
                    <label className="nb-share__row">
                      <span className="nb-share__icon" aria-hidden>{nb.visibility !== 'private' ? <Globe className="size-4" /> : <Lock className="size-4" />}</span>
                      <span className="nb-share__text">
                        <strong>{t('share_with_project')}</strong>
                        <span className="text-muted-foreground">{t('share_help')}</span>
                      </span>
                      <Switch checked={nb.visibility !== 'private'} onCheckedChange={(on) => void setVisibility(on ? 'project' : 'private')} aria-label={t('share_with_project')} />
                    </label>
                    {nb.visibility !== 'private' ? (
                      <label className="nb-share__row">
                        <span className="nb-share__icon" aria-hidden><Users className="size-4" /></span>
                        <span className="nb-share__text">
                          <strong>{t('share_can_edit')}</strong>
                          <span className="text-muted-foreground">{t('share_can_edit_help')}</span>
                        </span>
                        <Switch checked={nb.visibility === 'project_edit'} onCheckedChange={(on) => void setVisibility(on ? 'project_edit' : 'project')} aria-label={t('share_can_edit')} />
                      </label>
                    ) : null}
                  </div>
                </PopoverContent>
              </Popover>
            ) : null}
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" aria-label={t('export')}><Download /></Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>{t('export')}</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuLabel>{t('export_report')}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => void onExport('pdf')}><FileText />{t('export_pdf')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onExport('html')}><FileText />{t('export_html')}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuLabel>{t('export_notebook')}</DropdownMenuLabel>
                <DropdownMenuItem onSelect={() => void onExport('pdf-code')}><FileText />{t('export_pdf_code')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onExport('html-code')}><Code />{t('export_html_code')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onExport('ipynb')}><Download />{t('export_ipynb')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onExport('ipynb-outputs')}><Download />{t('export_ipynb_outputs')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {ai.available && nb ? (
              // The Agent, working on this notebook: it writes and runs cells, reads the results and
              // tries again. ⌘J on a cell stays the quick, one-step question.
              <AicserUi>
                <AskAicserSheet
                  shortcut={false}
                  open={copilotOpen}
                  onOpenChange={setCopilotOpen}
                  pendingQuestion={pendingQuestion}
                  surface={{ kind: 'notebook', id: nb.id, title }}
                  getContext={() => {
                    const cell = cells.find((c) => c.id === focusedId);
                    return cell ? { where: `the cell ${cell.name || cells.indexOf(cell) + 1}`, selection: String(cell.source ?? '').slice(0, 3000) } : {};
                  }}
                  onBeforeRun={async () => {
                    if (!readOnly) await saveNow();
                  }}
                  onChanged={() => load()}
                  onPresence={setAicserWorking}
                  placeholder={uiText("Ask about this notebook, or ask for work: new analysis cells from your data, fixes for failing cells, a summary of the results. Aicser runs what it writes and checks the results.")}
                />
              </AicserUi>
            ) : null}
            {nb ? (
              <DashboardCollabCommentsPanel
                dashboardId={nb.id}
                apiRoot="/api/notebooks"
                open={commentsOpen}
                onOpenChange={setCommentsOpen}
                selectedWidgetId={selectedId}
                widgetTitle={cellLabel}
                canModerate={!readOnly}
                triggerSize="middle"
                anchorTerms={{
                  attach: (name) => t('comment_attach_cell', { cell: name }),
                  on: t('comment_on_cell'),
                  only: t('comment_only_cell'),
                  selected: t('comment_selected_cell'),
                }}
              />
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" aria-label={t('more')}><MoreHorizontal /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={py.status === 'off'} onSelect={() => void onMore('restart')}><RefreshCw />{t('restart_python')}</DropdownMenuItem>
                {readOnly ? null : <DropdownMenuItem disabled={busy || !cells.length} onSelect={() => void onMore('restart_run')}><Play />{t('restart_run_all')}</DropdownMenuItem>}
                {readOnly ? null : <DropdownMenuItem onSelect={() => void onMore('clear')}><Eraser />{t('clear_outputs')}</DropdownMenuItem>}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void onMore('shortcuts')}>{t('keyboard_shortcuts')}</DropdownMenuItem>
                {ai.available && !readOnly ? (
                  <DropdownMenuItem onSelect={() => void onMore('inline_ai')}>{inlineOn ? <Check /> : <span className="inline-block w-3.5" aria-hidden />}{t('inline_ai')}</DropdownMenuItem>
                ) : null}
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!resultInfos.length} onSelect={() => void onMore('dataset')}><Save />{t('save_as_dataset')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onMore('duplicate')}><Copy />{t('duplicate')}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => void onMore('history')}><History />{t('menu_version_history')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void onMore('governance')}><ShieldCheck />{t('menu_governance')}</DropdownMenuItem>
                {isEnterpriseEdition() ? <DropdownMenuItem onSelect={() => void onMore('schedule')}><Clock />{t('menu_schedule_refresh')}</DropdownMenuItem> : null}
                {nb?.is_owner ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem variant="destructive" onSelect={() => void onMore('delete')}><Trash2 />{t('delete')}</DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        )}
      />

      <div className="nb-command-bar" role="toolbar" aria-label={t('command_bar')}>
        <div className="flex flex-wrap items-center gap-2">
          {!readOnly ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline"><Plus />{t('add_cell_short')}</Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => addCell('python', insertAfterIndex)}>{TYPE_ICON.python}{t('add_code')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => addCell('sql', insertAfterIndex)}>{TYPE_ICON.sql}{t('type_sql')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => addCell('markdown', insertAfterIndex)}>{TYPE_ICON.markdown}{t('add_markdown')}</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => addCell('chart', insertAfterIndex)}>{TYPE_ICON.chart}{t('type_chart')}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => addCell('pivot', insertAfterIndex)}>{TYPE_ICON.pivot}{t('type_pivot')}</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {busy ? (
            <Button variant="destructive" onClick={stop}><Square />{t('stop')}</Button>
          ) : (
            <Button onClick={() => void runAll()} disabled={!cells.length}>
              <Play />
              {t('run_all')}
            </Button>
          )}
        </div>
        <div className="nb-command-bar__end flex flex-wrap items-center gap-2">
          {notebookSettings.parameters.length ? (
            <div className="nb-param-bar flex flex-wrap items-center gap-1">
              {notebookSettings.parameters.map((p) => (
                <Input
                  key={p.name}
                  className="h-7 w-[120px]"
                  placeholder={p.label || p.name}
                  value={paramValues[p.name] != null ? String(paramValues[p.name]) : ''}
                  onChange={(e) => setParamValues((prev) => ({ ...prev, [p.name]: e.target.value }))}
                  aria-label={p.name}
                />
              ))}
            </div>
          ) : null}
          <LivePeers
            room={room}
            where={(p) => {
              const at = p.client_id != null ? (room?.awareness.getStates().get(p.client_id) as { cell?: string } | undefined)?.cell : undefined;
              const n = cells.findIndex((c) => c.id === at);
              return n >= 0 ? t('live_on_cell', { n: n + 1 }) : null;
            }}
            onFollow={(p) => {
              const at = p.client_id != null ? (room?.awareness.getStates().get(p.client_id) as { cell?: string } | undefined)?.cell : undefined;
              if (at) document.querySelector(`[data-cell-id="${CSS.escape(at)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }}
          />
          {pyLabel ? (
            <Tooltip>
              <TooltipTrigger asChild>
              <span className={`nb-session${py.status === 'failed' ? ' nb-session--error' : py.status === 'ready' ? ' nb-session--ready' : py.status === 'busy' ? ' nb-session--busy' : ''}`}>
                <span className="nb-session__dot" aria-hidden />
                <span className="nb-session__label">{pyLabel}</span>
              </span>
              </TooltipTrigger>
              {py.status === 'starting' ? <TooltipContent>{t('python_note')}</TooltipContent> : null}
            </Tooltip>
          ) : null}
          {!sidebarOpen ? (
            <Button variant="outline" onClick={() => toggleSidebar(true)}><Database />{t('menu_data')}</Button>
          ) : null}
        </div>
      </div>
      </div>

      {cells.length && notebookSettings.certification.status === 'approved' ? (
        <div className="nb-meta-strip" aria-label={t('meta_strip')}>
          <span className="text-green-700">{t('governance_cert_approved_badge')}</span>
        </div>
      ) : null}

      {saveState === 'conflict' ? (
        <Alert variant="warning" title={t('conflict')} action={<Button size="sm" variant="outline" onClick={() => void load()}>{t('reload')}</Button>} />
      ) : null}
      {readOnly ? (
        <Alert
          title={t('read_only')}
          action={<Button size="sm" variant="outline" onClick={() => void onMore('duplicate')}>{t('make_copy')}</Button>}
        />
      ) : null}

      <div className={`nb-body${sidebarOpen ? ' nb-body--side' : ''}`}>
        <div className="nb-main">
          <div className="nb-doc">
          {cells.length === 0 ? (
            <Empty
              description={t('empty_notebook')}
              action={
                <div className="flex flex-wrap justify-center gap-2">
                  {(['sql', 'python', 'markdown'] as CellType[]).map((type) => (
                    <Button key={type} variant="outline" onClick={() => addCell(type, -1)}>{t(`add_${type}`)}</Button>
                  ))}
                </div>
              }
            />
          ) : (
            <div className="nb-cells">
              {cells.map((cell, index) => {
                const from = cell.type === 'chart' || cell.type === 'pivot' ? cell.chart?.from : undefined;
                const chartData = from ? resultFor(from) ?? chartFrames[`${cell.id}:${from}`] ?? null : null;
                const producer = from && !chartData ? cells.find((c) => c.type === 'sql' && c.name === from) : undefined;
                const stale = Boolean(cell.output && ranSig[cell.id] !== undefined && ranSig[cell.id] !== signature(cell));
                return (
                  <div className="nb-block-wrap" key={cell.id}>
                    {!readOnly ? <BlockHandle onInsert={(type, above) => addCell(type, above ? index - 1 : index)} /> : null}
                    <NotebookCell
                      cell={cell}
                      index={index}
                      count={cells.length}
                      readOnly={readOnly}
                      running={runningId === cell.id}
                      selected={selectedId === cell.id}
                      onRunInsert={() => void runInsert(cellsRef.current.find((c) => c.id === cell.id) ?? cell)}
                      onEscape={() => selectCell(cell.id)}
                      onSaveNow={() => void saveNow()}
                      busy={busy}
                      dark={isDarkMode}
                      execCount={execCounts[cell.id]}
                      stale={stale}
                      dataSources={sourceOptions}
                      results={resultInfos}
                      chartData={chartData}
                      chartProducer={producer ? { id: producer.id, name: from! } : null}
                      liveImages={liveImages[cell.id]}
                      liveText={liveText?.id === cell.id ? liveText.text : undefined}
                      controls={controls[cell.id]}
                      onControl={(id, value) => moveControl(cell, id, value)}
                      asking={asking?.id === cell.id ? asking : null}
                      canMerge={canMerge(index)}
                      onCellAction={(action) => {
                        if (action === 'copy') copyCell(cell.id);
                        else if (action === 'cut') { copyCell(cell.id); removeCell(cell.id); }
                        else if (action === 'paste') pasteCell(index);
                        else if (action === 'split') splitCell(cell.id);
                        else mergeBelow(index);
                      }}
                      aiAvailable={ai.available}
                      onChange={(patch) => changeCell(cell.id, patch)}
                      onPickChartSource={(f) => void pickChartSource(cell.id, f)}
                      onRun={(advance) => {
                        const current = cellsRef.current.find((c) => c.id === cell.id) ?? cell;
                        void (advance ? runAndAdvance(current) : runCell(current));
                      }}
                      onStop={stop}
                      onRunRange={(range) => void runMany(range === 'above' ? cellsRef.current.slice(0, index) : cellsRef.current.slice(index))}
                      onRunCell={(id) => { const c = cellsRef.current.find((x) => x.id === id); if (c) void runMany([c]); }}
                      onDelete={() => removeCell(cell.id)}
                      onMove={(d) => moveCell(cell.id, d)}
                      onAskAi={(prompt) => askAi(cell, prompt)}
                      onOutputAction={(action) => void outputAction(cellsRef.current.find((c) => c.id === cell.id) ?? cell, action)}
                      onFocus={() => { setFocusedId(cell.id); setSelectedId(cell.id); emitFocus(cell.id); }}
                      onPublish={readOnly ? undefined : (target) => setPublishing({ cellId: cell.id, target })}
                      onSlashBlock={readOnly ? undefined : (type) => handleSlashBlock(cell.id, index, type)}
                      registerEditor={(handle) => {
                        if (handle) {
                          editors.current.set(cell.id, handle);
                          if (pendingFocus.current === cell.id) {
                            pendingFocus.current = null;
                            setTimeout(handle.focus, 0);
                          }
                        } else {
                          editors.current.delete(cell.id);
                        }
                      }}
                    />
                  </div>
                );
              })}
              {!readOnly ? <AddBar label={t('add_cell')} onAdd={(type) => addCell(type, cells.length - 1)} /> : null}
            </div>
          )}
          </div>
        </div>
        {sidebarOpen ? (
          <DataSidebar
            dataSources={sourceOptions}
            outline={notebookOutline}
            sourceId={sidebarSource}
            onSourceChange={(id) => {
              setSideSource(id);
              if (focused?.type === 'sql' && !focused.data_source_id && !readOnly) changeCell(focused.id, { data_source_id: id });
            }}
            results={resultInfos}
            onInsert={(text, kind) => insertIntoCell(text, { kind, sourceId: sidebarSource })}
            onClose={() => toggleSidebar(false)}
            variables={<VariablesPanel variables={py.variables} onInsert={insertPython} />}
            files={(
              <FilesPanel
                files={files.files}
                canEdit={!readOnly}
                uploading={files.uploading}
                onUpload={(list) => tell(files.upload(list))}
                onInsert={insertPython}
                onDownload={(f) => tell(downloadFile(f))}
                onKeep={(f) => tell(files.keep(f))}
                onRemove={(f) => tell(files.remove(f))}
              />
            )}
          />
        ) : null}
      </div>

      {nb ? (
        <NotebookGovernanceDrawer
          open={governanceOpen}
          notebookId={nb.id}
          canEdit={!readOnly}
          settings={notebookSettings}
          onClose={() => setGovernanceOpen(false)}
          onSettingsChange={setNotebookSettings}
        />
      ) : null}

      <Dialog open={shortcutsOpen} onOpenChange={(open) => { if (!open) setShortcutsOpen(false); }}>
        <DialogContent className="sm:max-w-[640px]">
          <DialogHeader><DialogTitle>{t('keyboard_shortcuts')}</DialogTitle></DialogHeader>
        <div className="nb-shortcuts">
          {([
            ['editing', [['Shift+Enter', 'sc_run_next'], ['Ctrl/⌘+Enter', 'sc_run'], ['Alt+Enter', 'sc_run_insert'], ['Shift+Tab', 'sc_docs'], ['Ctrl/⌘+Shift+-', 'sc_split'], ['Ctrl/⌘+S', 'sc_save'], ['Esc', 'sc_command']]],
            ['command', [['Enter', 'sc_edit'], ['↑ / K · ↓ / J', 'sc_move'], ['A · B', 'sc_insert'], ['D D', 'sc_delete'], ['Z', 'sc_undo'], ['C · X · V', 'sc_copy'], ['Shift+M', 'sc_merge'], ['O', 'sc_output'], ['Y · M · Q', 'sc_type'], ['I I', 'sc_stop'], ['0 0', 'sc_restart'], ['H · ?', 'sc_help']]],
            ['anywhere', [['Ctrl/⌘+Shift+Enter', 'sc_run_all']]],
          ] as Array<[string, Array<[string, string]>]>).map(([group, rows]) => (
            <section key={group}>
              <h4>{t(`sc_group_${group}`)}</h4>
              <dl>
                {rows.map(([keys, label]) => (
                  <React.Fragment key={label}>
                    <dt>{keys.split(' · ').map((k, i) => <React.Fragment key={k}>{i ? ' · ' : ''}<kbd>{k}</kbd></React.Fragment>)}</dt>
                    <dd>{t(label)}</dd>
                  </React.Fragment>
                ))}
              </dl>
            </section>
          ))}
        </div>
        </DialogContent>
      </Dialog>

      {nb && isEnterpriseEdition() ? (
        <ScheduleDialog
          open={scheduleOpen}
          notebookId={nb.id}
          canEdit={!readOnly}
          defaultRunParameters={paramValues}
          onClose={() => setScheduleOpen(false)}
          onShowRun={(id) => void showRun(id)}
        />
      ) : null}
      {nb ? (
        <VersionHistoryDrawer
          open={historyOpen}
          notebookId={nb.id}
          current={cells}
          canRestore={!readOnly}
          onClose={() => setHistoryOpen(false)}
          onRestored={() => void load()}
        />
      ) : null}
      <PublishDialog
        open={Boolean(publishing)}
        target={publishing?.target ?? 'library'}
        cell={cells.find((c) => c.id === publishing?.cellId) ?? null}
        cells={cells}
        notebookId={nb.id}
        frameFor={async (name) => resultFor(name) ?? (await py.getFrame(name, 200000).catch(() => null))}
        onClose={() => setPublishing(null)}
      />

      <SurfaceInlineAsk
        open={Boolean(inlineAskCell)}
        anchor={inlineAskCell ? document.querySelector(`[data-cell-id="${inlineAskCell}"]`) : null}
        scopeLabel={inlineAskScope}
        onClose={() => setInlineAskCell(null)}
        onSubmit={(question: string) => {
          setPendingQuestion({ id: Date.now(), text: tAsk('inline_question', { scope: inlineAskScope, question }) });
          setCopilotOpen(true);
        }}
      />
      <Dialog open={saveOpen} onOpenChange={(open) => { if (!open) setSaveOpen(false); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>{t('save_as_dataset')}</DialogTitle></DialogHeader>
          <div className="flex flex-col gap-3">
            <p className="m-0 text-sm text-muted-foreground">{t('save_dataset_desc')}</p>
            <NativeSelect className="w-full" value={saveFrom ?? ''} aria-label={t('save_which')} onChange={(e) => setSaveFrom(e.target.value)}>
              {resultInfos.map((r) => <NativeSelectOption key={r.name} value={r.name}>{r.name}</NativeSelectOption>)}
            </NativeSelect>
            <Input value={saveName} maxLength={120} onChange={(e) => setSaveName(e.target.value)} aria-label={t('dataset_name')} placeholder={t('dataset_name')} />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSaveOpen(false)}>{t('cancel')}</Button>
            <Button disabled={savingDataset} onClick={() => void saveDataset()}>{savingDataset ? <Spinner /> : null}{t('save')}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </AicserUi>
  );
}

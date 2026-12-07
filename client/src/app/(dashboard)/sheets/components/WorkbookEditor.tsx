'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { notify } from '@/lib/ui/notify';
import {
  BarChart3, BookOpen, Check, Clock, Cloud, Copy, Database, Download, History, Lightbulb, Lock, MoreHorizontal, Plus, RefreshCw, ShieldCheck, Table2, Trash2, Upload, Users, ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Grid3x3, ImagePlus, PanelBottom, PanelLeftDashed, PanelTop, PanelTopDashed, Rows3, Sigma, TableColumnsSplit, TableRowsSplit, WrapText, ArrowDownAZ, Columns2, CopyMinus, ListFilter, ListRestart, RemoveFormatting, Search,
} from 'lucide-react';
import { FindDialog, SortFilterDialog, SplitDialog } from './SheetDataDialogs';
import { looksLikeHeader, regionAt, removeDuplicates, searchRegion, showAllRows, splitColumn, trimSpaces, type DataModel, type Region } from './sheetDataTools';
import { OfficeTabs, type OfficeTab } from '@/components/office/OfficeTabs';
import { ToolButton, ToolGroup } from '@/components/office/Toolbar';
import { pickImages } from '@/lib/office/files';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { AicserCaret } from '@/components/office/AicserCaret';
import { SheetMath } from './SheetMath';
import { DocumentToolbar } from '@/components/work-surface/DocumentToolbar';
import '@/components/work-surface/work-surface.css';
import { IronCalc, Model, init } from '@ironcalc/workbook';
import '@ironcalc/workbook/style.css';
import { useDataSources } from '@/hooks/useDataSources';
import { useAiAvailability } from '@/hooks/useAiAvailability';
import { useProjectStore } from '@/stores/useProjectStore';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { persistSelectedDataSourceId } from '@/stores/useDataSourceStore';
import { useThemeMode } from '@/components/Providers/ThemeModeContext';
import {
  fromBase64, toBase64, workbookService, type DataRange, type Workbook, type WorkbookSettings, type WorkbookVisualEmbed,
} from '@/services/workbookService';
import { SheetVisualEmbeds } from './SheetVisualEmbeds';
import { newVisualEmbedId } from './sheetVisualEmbed';
import { defaultParamValues } from '../../notebooks/utils/parameters';
import { emptySettings, WorkbookGovernanceDrawer } from './WorkbookGovernanceDrawer';
import { DashboardCollabCommentsPanel } from '../../dashboards/components/DashboardCollabCommentsPanel';
import '../../dashboards/styles/comments.css';
import { clearArea, writeTable } from './cellEncoding';
import { installWrapFit } from './fitWrapModel';
import { applySheetFormat, type SheetFormat } from './sheetAutoFormat';
import { DataRangeDialog, type RangeRequest } from './DataRangeDialog';
import { DataRangesPanel } from './DataRangesPanel';
import {
  findAnalyzeBindingAt,
  newAnalyzeBindingId,
  type WorkbookAnalyzeBinding,
} from './sheetAnalyzeBindings';
import { WorkbookHistoryDrawer } from './WorkbookHistoryDrawer';
import { WorkbookScheduleDialog } from './WorkbookScheduleDialog';
import { SheetAnalyzePanel, type AnalyzeTab, type SheetAnalyzeRestore } from './SheetAnalyzePanel';
import { areaRef, cellRef, newRangeId, overlaps, runRangeQuery, seedKey } from './sheetData';
import { resolveSheetWriteAnchor } from './sheetInsertAnchor';
import type { SheetGridSelection } from './sheetTableExtract';
import { selectionFromModel } from './sheetTableExtract';
import { buildSheetStudioSurfaceContext } from '@/agent/sheetSurfaceContext';
import { applySheetChanges } from '@/agent/applySheetChanges';
import type { SurfaceAgentAction, SurfaceSheetChanges } from '@/agent/surfaceAgentTypes';
import { SurfaceCopilotDrawer, SurfaceInlineAsk } from '@/ee';
import { AskAicserSheet } from '@/components/agent-panel/AskAicserSheet';
import { inlineAskShortcutLabel, isInlineAskShortcut, type PendingSurfaceQuestion } from '@/agent/inlineAsk';
import { forDarkGrid, readSheetThemeToken, sheetCss, sheetThemeVariables } from './sheetTheme';
import '../sheets.css';
import { dialog as ask } from '@/lib/ui/dialog';
import * as Y from 'yjs';
import { useLiveRoom } from '@/hooks/useLiveRoom';
import type { LiveRoom } from '@/lib/live/room';
import { LivePeers } from '@/components/live/LivePeers';

const LIVE_LOCAL = Symbol('this tab');

const LANGUAGE = 'en';
const POLL_MS = 800;
const SAVE_DELAY_MS = 1500;

let wasmReady: Promise<unknown> | null = null;
function ensureEngine() {
  wasmReady ??= init();
  return wasmReady;
}

type MenuEntry = {
  key?: string;
  label?: React.ReactNode;
  icon?: React.ReactNode;
  title?: string;
  /** Consecutive items with the same group render under one heading. */
  group?: string;
  danger?: boolean;
  type?: 'divider';
};

function MenuButton({
  items,
  onSelect,
  children,
}: {
  items?: Array<MenuEntry | false | null | undefined>;
  onSelect: (key: string) => void;
  children: React.ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
      <DropdownMenuContent>
        {(items ?? []).filter(Boolean).map((item, index, all) => {
          const entry = item as MenuEntry;
          const prev = all[index - 1] as MenuEntry | undefined;
          if (entry.type === 'divider') return <DropdownMenuSeparator key={`sep-${index}`} />;
          const newGroup = !!entry.group && entry.group !== prev?.group;
          return (
            <DropdownMenuGroup key={entry.key ?? index}>
              {newGroup && index > 0 && prev?.type !== 'divider' ? <DropdownMenuSeparator /> : null}
              {newGroup ? <DropdownMenuLabel>{entry.group}</DropdownMenuLabel> : null}
              <DropdownMenuItem
                variant={entry.danger ? 'destructive' : 'default'}
                title={entry.title}
                onSelect={() => { if (entry.key) onSelect(entry.key); }}
              >
                {entry.icon}
                {entry.label}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

type SaveState = 'saved' | 'dirty' | 'saving' | 'conflict' | 'error' | 'gone';

export function WorkbookEditor({ workbookId }: { workbookId: string }) {
  const t = useTranslations('sheets');
  const tAsk = useTranslations('surface_copilot');
  const tSurface = useTranslations('surface_copilot');

  const message = notify;
  const router = useRouter();
  const { isDarkMode } = useThemeMode();
  const token = useMemo(() => readSheetThemeToken(isDarkMode), [isDarkMode]);
  const projectId = useProjectStore((s) => s.currentProjectId);
  const { dataSources } = useDataSources();
  const ai = useAiAvailability(false, isEnterpriseEdition());

  const [wb, setWb] = useState<Workbook | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [model, setModel] = useState<Model | null>(null);
  const [renderKey, setRenderKey] = useState(0);
  const [title, setTitle] = useState('');
  const [aicserWorking, setAicserWorking] = useState(false);
  const [ranges, setRanges] = useState<DataRange[]>([]);
  const [saveState, setSaveState] = useState<SaveState>('saved');
  const [saveProblem, setSaveProblem] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ edit?: DataRange } | null>(null);
  const [panelOpen, setPanelOpen] = useState(false);
  const [refreshing, setRefreshing] = useState<Set<string>>(new Set());
  const [historyOpen, setHistoryOpen] = useState(false);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [analyzeOpen, setAnalyzeOpen] = useState(false);
  const [analyzeTab, setAnalyzeTab] = useState<AnalyzeTab>('pivot');
  const [analyzeRestore, setAnalyzeRestore] = useState<SheetAnalyzeRestore | null>(null);
  const [analyzeRestoreKey, setAnalyzeRestoreKey] = useState<string | null>(null);
  const [copilotView, setCopilotView] = useState<'ask' | 'formula'>('ask');
  const [formulaSubMode, setFormulaSubMode] = useState<'write' | 'explain'>('write');
  const [syncingAi, setSyncingAi] = useState(false);
  const [syncedSourceId, setSyncedSourceId] = useState<string | null>(null);
  const [selectedRef, setSelectedRef] = useState<string | null>(null);
  const [gridSelection, setGridSelection] = useState<SheetGridSelection | null>(null);
  const [gridEl, setGridEl] = useState<HTMLDivElement | null>(null);
  const [wbSettings, setWbSettings] = useState<WorkbookSettings>(emptySettings);
  const [paramValues, setParamValues] = useState<Record<string, unknown>>({});
  const [governanceOpen, setGovernanceOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [copilotOpen, setCopilotOpen] = useState(false);
  // ⌘J in the sheet: a one-line question about the selected cells, answered (and applied) by the AI panel.
  const [inlineAskOpen, setInlineAskOpen] = useState(false);
  const [pendingQuestion, setPendingQuestion] = useState<PendingSurfaceQuestion | null>(null);
  useEffect(() => {
    if (!ai.available) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isInlineAskShortcut(e)) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.ant-modal, .ant-drawer, .surface-inline-ask')) return;
      e.preventDefault();
      setInlineAskOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ai.available]);

  const modelRef = useRef<Model | null>(null);
  const versionRef = useRef(0);
  const rangesRef = useRef<DataRange[]>([]);
  rangesRef.current = ranges;
  const titleRef = useRef('');
  titleRef.current = title;
  // Edited together: every change goes to the room as the engine's own diffs; one person's tab saves.
  const live = useLiveRoom('workbook', workbookId, Boolean(wb));
  const room = live.room;
  const liveDiffsRef = useRef<((changes: Uint8Array) => void) | null>(null);
  const readOnly = wb
    ? !(wb.can_edit ?? wb.is_owner) || room?.role === 'view' || (wbSettings.certification.status === 'approved' && Boolean(wbSettings.certification.locks_edits))
    : true;
  const paramValuesRef = useRef(paramValues);
  paramValuesRef.current = paramValues;

  const sourceOptions = useMemo(() => dataSources.map((d) => ({ value: String(d.id), label: d.name })), [dataSources]);
  // The sheet follows the app theme. In dark mode the chrome (toolbar, formula bar, tabs, panels,
  // menus) takes the dark palette directly, while the grid is shown through a lightness-flipping
  // filter so cells with their own colours (from Excel files and cell styles) stay readable; the
  // grid palette is pre-filtered so it still looks exactly like the dark theme (sheetTheme.ts).
  const chromeVars = useMemo(() => sheetThemeVariables(token, isDarkMode), [token, isDarkMode]);
  const themeVariables = useMemo(() => (isDarkMode ? forDarkGrid(chromeVars) : chromeVars), [chromeVars, isDarkMode]);
  const tTabs = useTranslations('office_tabs');
  const tData = useTranslations('sheet_data');
  const tFind = useTranslations('office_find');
  const [dataTool, setDataTool] = useState<{ kind: 'sort' | 'filter' | 'find' | 'split'; region: Region; start: number } | null>(null);
  const [engineTools, setEngineTools] = useState(true);
  const sheetStyles = useMemo(() => sheetCss(themeVariables, isDarkMode ? chromeVars : null), [chromeVars, themeVariables, isDarkMode]);
  const markDirty = useCallback(() => setSaveState((s) => (s === 'conflict' || s === 'gone' ? s : 'dirty')), []);
  const redraw = useCallback(() => setRenderKey((k) => k + 1), []);

  // The grid re-renders only when what it shows changes. Rendering it again on every keystroke in
  // the title (and every save-state change) made it take keyboard focus back to the cells.
  const grid = useMemo(
    () => (gridEl && model ? (
      // Rebuilt on a theme switch: the grid reads its colours when it is created. The filler
      // stretches only the grid; IronCalc's tooltips and menus go straight into gridEl.
      <div className="wb-fill">
        <IronCalc key={`${renderKey}-${isDarkMode ? 'dark' : 'light'}`} model={model} canEdit={!readOnly} themeVariables={themeVariables} rootContainer={gridEl} />
      </div>
    ) : null),
    [gridEl, model, readOnly, themeVariables, renderKey, isDarkMode],
  );

  // ── Load ────────────────────────────────────────────────────────────────
  const load = useCallback(async () => {
    try {
      const data = await workbookService.get(workbookId);
      await ensureEngine();
      const m = Model.from_bytes(fromBase64(data.doc), LANGUAGE);
      installWrapFit(m);
      m.flushSendQueue(); // nothing to save yet
      modelRef.current = m;
      versionRef.current = data.version;
      setWb(data);
      setTitle(data.title);
      setRanges(data.ranges || []);
      const settings = data.settings ?? emptySettings;
      setWbSettings(settings);
      setParamValues(defaultParamValues(settings.parameters));
      setModel(m);
      setSaveState('saved');
      setLoadError(null);
      redraw();
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('load_failed'));
    }
  }, [workbookId, redraw, t]);

  useEffect(() => {
    void load();
  }, [load]);

  // ── Save ────────────────────────────────────────────────────────────────
  const saveNow = useCallback(async () => {
    const m = modelRef.current;
    if (!m || !wb || readOnly) return;
    if (room && !room.saves) {
      setSaveState('saved'); // the room's saver writes everyone's changes
      return;
    }
    setSaveState('saving');
    try {
      const saved = await workbookService.update(wb.id, {
        title: titleRef.current.trim() || wb.title,
        doc: toBase64(m.toBytes()),
        ranges: rangesRef.current,
        version: versionRef.current,
      });
      versionRef.current = saved.version;
      setSaveProblem(null);
      setSaveState((s) => (s === 'saving' ? 'saved' : s));
    } catch (err) {
      const status = (err as { status?: number })?.status;
      setSaveProblem(typeof status === 'number' && status >= 400 && status < 500 && err instanceof Error ? err.message : null);
      setSaveState(status === 409 ? 'conflict' : status === 404 ? 'gone' : 'error');
    }
  }, [wb, readOnly, room]);

  const builtForRef = useRef<LiveRoom | null>(null);
  useEffect(() => {
    if (!room || !model) return undefined;
    const sheet = room.doc.getMap<unknown>('sheet');
    const rebuild = () => {
      const base = sheet.get('base');
      const diffs = sheet.get('diffs') as Y.Array<Uint8Array> | undefined;
      if (!(base instanceof Uint8Array)) return false;
      const m = Model.from_bytes(base, LANGUAGE);
      installWrapFit(m);
      for (const d of diffs?.toArray() ?? []) m.applyExternalDiffs(d);
      m.flushSendQueue();
      modelRef.current = m;
      setModel(m);
      redraw();
      return true;
    };
    if (builtForRef.current !== room) {
      builtForRef.current = room;
      if (room.seed) {
        room.fill(() => {
          sheet.set('base', model.toBytes());
          sheet.set('diffs', new Y.Array<Uint8Array>());
        });
      } else if (rebuild()) {
        return undefined; // runs again with the room's model
      }
    }
    const diffs = sheet.get('diffs') as Y.Array<Uint8Array>;
    let saver = room.saves;
    liveDiffsRef.current = room.role === 'edit'
      ? (changes) => {
          room.doc.transact(() => {
            diffs.push([changes]);
            // Now and then the whole workbook takes the place of the diffs so far (others' new ones stay).
            if (room.saves && diffs.length > 1000) {
              sheet.set('base', model.toBytes());
              diffs.delete(0, diffs.length);
            }
          }, LIVE_LOCAL);
        }
      : null;
    const onDiffs = (event: Y.YArrayEvent<Uint8Array>, tr: Y.Transaction) => {
      if (tr.origin === LIVE_LOCAL) return;
      let applied = false;
      for (const part of event.changes.delta) {
        for (const d of (part.insert as Uint8Array[] | undefined) ?? []) {
          model.applyExternalDiffs(d);
          applied = true;
        }
      }
      if (!applied) return;
      window.dispatchEvent(new Event('resize')); // the grid repaints without being rebuilt
      if (room.saves) markDirty();
    };
    const onSheet = (event: Y.YMapEvent<unknown>, tr: Y.Transaction) => {
      if (tr.origin !== LIVE_LOCAL && event.keysChanged.has('base') && !tr.local) rebuild();
    };
    diffs.observe(onDiffs);
    sheet.observe(onSheet);
    const offPeers = room.onChange(() => {
      if (room.saves && !saver) markDirty();
      saver = room.saves;
    });
    const offSaved = room.onSavedElsewhere((saved) => {
      if (saved.session === room.sid) return;
      versionRef.current = Math.max(versionRef.current, saved.version);
      setSaveState((st) => (st === 'conflict' ? 'saved' : st));
      if (room.peers.some((p) => p.sid === saved.session) || !room.saves) return;
      // A refresh run, a restore or Aicser changed the saved file: the saver puts it in the room for everyone.
      void workbookService.get(workbookId).then((latest) => {
        versionRef.current = latest.version;
        room.doc.transact(() => {
          sheet.set('base', fromBase64(latest.doc));
          diffs.delete(0, diffs.length);
        });
      });
    });
    return () => {
      diffs.unobserve(onDiffs);
      sheet.unobserve(onSheet);
      offPeers();
      offSaved();
      liveDiffsRef.current = null;
    };
  }, [room, model]); // eslint-disable-line react-hooks/exhaustive-deps

  // Edits made in the grid show up in the engine's change queue; drain it and save shortly after.
  useEffect(() => {
    if (!model) return;
    const timer = window.setInterval(() => {
      const changes = model.flushSendQueue();
      if (changes.length > 1 && !readOnly) {
        markDirty();
        liveDiffsRef.current?.(changes);
      }
      const v = model.getSelectedView();
      const name = model.getWorksheetsProperties()[v.sheet]?.name ?? 'Sheet1';
      setSelectedRef(cellRef(name, v.row, v.column));
      setGridSelection(selectionFromModel(model, (s) => model.getWorksheetsProperties()[s]?.name ?? 'Sheet1'));
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [model, readOnly, markDirty]);

  useEffect(() => {
    if (saveState !== 'dirty' || readOnly) return;
    const timer = window.setTimeout(() => void saveNow(), SAVE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [saveState, readOnly, saveNow, title, ranges]);

  useEffect(() => {
    if (saveState !== 'error' || saveProblem) return;
    const timer = window.setTimeout(() => void saveNow(), 8000);
    return () => window.clearTimeout(timer);
  }, [saveState, saveProblem, saveNow]);

  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (saveState === 'dirty' || saveState === 'saving') e.preventDefault();
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [saveState]);

  // Deleted somewhere else while open (another tab, the list's Delete): nothing typed here is lost.
  const restoreDeleted = useCallback(async () => {
    if (!wb) return;
    try {
      await workbookService.restore(wb.id);
      setSaveState('dirty');
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('save_error'));
    }
  }, [wb, message, t]);

  const saveAsNew = useCallback(async () => {
    const m = modelRef.current;
    if (!m || !wb) return;
    try {
      const copy = await workbookService.create({
        title: titleRef.current.trim() || wb.title, project_id: projectId ? String(projectId) : null, timezone: wb.timezone,
      });
      await workbookService.update(copy.id, { doc: toBase64(m.toBytes()), ranges: rangesRef.current, version: copy.version });
      setSaveState('saved');
      router.replace(`/sheets/${copy.id}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('save_error'));
    }
  }, [wb, message, projectId, router, t]);

  // ── Data ranges ─────────────────────────────────────────────────────────
  const sheetName = useCallback((sheet: number) => modelRef.current?.getWorksheetsProperties()[sheet]?.name ?? 'Sheet1', []);

  const activeSheetName = useMemo(() => {
    if (!model) return undefined;
    const idx = model.getSelectedSheet?.() ?? 0;
    return sheetName(idx);
  }, [model, sheetName]);

  const sheetCopilotContext = useMemo(
    () =>
      buildSheetStudioSurfaceContext({
        workbookId,
        title,
        intent: 'ask',
        model,
        ranges,
        sheetName,
        gridSelection,
        selectionA1: selectedRef ?? gridSelection?.label,
        sheetNameActive: activeSheetName,
        parameters: paramValues,
        askSnapshotStale: Boolean(syncedSourceId && saveState === 'dirty'),
        linkedAskDataSourceId: syncedSourceId ?? undefined,
        dataSourceId: syncedSourceId ?? ranges[0]?.data_source_id ?? undefined,
      }),
    [
      workbookId,
      title,
      model,
      ranges,
      sheetName,
      gridSelection,
      selectedRef,
      activeSheetName,
      paramValues,
      syncedSourceId,
      saveState,
      renderKey,
    ],
  );

  const fill = useCallback((m: Model, r: DataRange, columns: string[], rows: unknown[][]): DataRange => {
    clearArea(m, r.sheet, r.row, r.column, r.width, r.height);
    const out = writeTable(m, r.sheet, r.row, r.column, columns, rows);
    return { ...r, width: out.width, height: out.height };
  }, []);

  const refreshRange = useCallback(async (r: DataRange, quiet = false): Promise<DataRange | null> => {
    const m = modelRef.current;
    if (!m || r.mode !== 'live' || !r.data_source_id || !r.sql) return null;
    setRefreshing((prev) => new Set(prev).add(r.id));
    try {
      const res = await runRangeQuery(r.sql, r.data_source_id, projectId ? String(projectId) : null, undefined, paramValuesRef.current);
      const before = r.height;
      const next: DataRange = {
        ...fill(m, r, res.columns, res.rows),
        refreshed_at: new Date().toISOString(), row_count: res.total, truncated: res.total > res.rows.length, pending: false,
      };
      setRanges((prev) => prev.map((x) => (x.id === r.id ? next : x)));
      markDirty();
      redraw();
      if (!quiet && before && before !== next.height) {
        message.info(t('range_rows_changed', { name: r.name || '', before: Math.max(before - 1, 0), after: next.height - 1 }));
      }
      return next;
    } catch (err) {
      if (!quiet) message.error(err instanceof Error ? err.message : t('query_failed'));
      return null;
    } finally {
      setRefreshing((prev) => { const n = new Set(prev); n.delete(r.id); return n; });
    }
  }, [fill, markDirty, message, projectId, redraw, t]);

  const refreshAll = useCallback(async () => {
    const live = rangesRef.current.filter((r) => r.mode === 'live');
    let ok = 0;
    for (const r of live) if (await refreshRange(r, true)) ok += 1;
    if (ok < live.length) message.warning(t('refresh_partial', { ok, total: live.length }));
    else message.success(t('refresh_done', { n: ok }));
  }, [message, refreshRange, t]);

  // Ranges created by "Open as workbook" are filled the first time the owner opens it.
  const seeded = useRef(false);
  useEffect(() => {
    if (!model || !wb || readOnly || seeded.current) return;
    seeded.current = true;
    const pending = rangesRef.current.filter((r) => r.pending);
    if (!pending.length) return;
    void (async () => {
      for (const r of pending) {
        if (r.mode === 'live') {
          await refreshRange(r, true);
          continue;
        }
        let seed: { columns: string[]; rows: unknown[][] } | null = null;
        try {
          const raw = window.sessionStorage.getItem(seedKey(wb.id, r.id));
          seed = raw ? JSON.parse(raw) : null;
          window.sessionStorage.removeItem(seedKey(wb.id, r.id));
        } catch {
          seed = null;
        }
        const next = seed ? fill(model, r, seed.columns, seed.rows) : r;
        setRanges((prev) => prev.map((x) => (x.id === r.id ? { ...next, pending: false, refreshed_at: new Date().toISOString(),
          row_count: seed ? seed.rows.length : 0 } : x)));
      }
      markDirty();
      redraw();
    })();
  }, [model, wb, readOnly, refreshRange, fill, markDirty, redraw]);

  /** Puts a live range at the selected cell, or at `at` (the assistant names its cell). */
  const insertRange = useCallback(async (req: RangeRequest, at?: { sheet: number; row: number; column: number }) => {
    const m = modelRef.current;
    if (!m) return;
    const editing = at ? undefined : dialog?.edit;
    const v = m.getSelectedView();
    const anchor = editing ?? at ?? { sheet: v.sheet, row: v.row, column: v.column };
    const res = await runRangeQuery(req.sql, req.dataSourceId, projectId ? String(projectId) : null, undefined, paramValuesRef.current);
    const box = { sheet: anchor.sheet, row: anchor.row, column: anchor.column, width: res.columns.length, height: res.rows.length + 1 };
    const clash = rangesRef.current.find((r) => r.id !== editing?.id && overlaps(box, r));
    if (clash) throw new Error(t('range_overlaps', { name: clash.name || areaRef(sheetName(clash.sheet), clash) }));
    // Writing over the person's own cells asks first.
    if (!editing) {
      let used = 0;
      for (let c = box.column; c < box.column + box.width; c += 1) {
        used += Array.from(m.getRowsWithData(box.sheet, c)).filter((r) => r >= box.row && r < box.row + box.height).length;
      }
      if (used) {
        const go = await new Promise<boolean>((resolve) => ask.confirm({
          title: t('range_overwrite_title'),
          content: t('range_overwrite_body', { n: used, area: areaRef(sheetName(box.sheet), box) }),
          okText: t('range_overwrite_ok'),
          onOk: () => resolve(true),
          onCancel: () => resolve(false),
        }));
        if (!go) return;
      }
    }
    const base: DataRange = editing
      ? { ...editing, data_source_id: req.dataSourceId, source_name: req.sourceName, sql: req.sql, name: req.name }
      : { id: newRangeId(), name: req.name, sheet: box.sheet, row: box.row, column: box.column, width: 0, height: 0, mode: 'live',
          data_source_id: req.dataSourceId, source_name: req.sourceName, sql: req.sql };
    const next: DataRange = {
      ...fill(m, base, res.columns, res.rows),
      refreshed_at: new Date().toISOString(), row_count: res.total, truncated: res.total > res.rows.length, pending: false,
    };
    setRanges((prev) => (editing ? prev.map((x) => (x.id === editing.id ? next : x)) : [...prev, next]));
    setDialog(null);
    setPanelOpen(true);
    markDirty();
    redraw();
    if (next.truncated) message.warning(t('range_truncated', { shown: res.rows.length, total: res.total }));
  }, [dialog, fill, markDirty, message, projectId, redraw, sheetName, t]);

  const goTo = useCallback((r: DataRange) => {
    const m = modelRef.current;
    if (!m) return;
    m.setSelectedSheet(r.sheet);
    m.setSelectedCell(r.row, r.column);
    m.setSelectedRange(r.row, r.column, r.row + Math.max(r.height, 1) - 1, r.column + Math.max(r.width, 1) - 1);
    m.setTopLeftVisibleCell(Math.max(1, r.row - 2), Math.max(1, r.column - 1));
    redraw();
  }, [redraw]);

  const unlinkRange = useCallback((r: DataRange, clear: boolean) => {
    const m = modelRef.current;
    if (!m) return;
    if (clear) clearArea(m, r.sheet, r.row, r.column, r.width, r.height);
    setRanges((prev) => prev.filter((x) => x.id !== r.id));
    markDirty();
    if (clear) redraw();
    message.success(clear ? t('range_deleted') : t('range_unlinked'));
  }, [markDirty, message, redraw, t]);

  // ── Menus ───────────────────────────────────────────────────────────────
  const exportXlsx = async () => {
    try {
      if (saveState === 'dirty' || saveState === 'saving') await saveNow();
      const { blob } = await workbookService.exportXlsx(workbookId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${(titleRef.current || 'workbook').replace(/[^\w .-]+/g, '').trim() || 'workbook'}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('export_failed'));
    }
  };

  const ensureWorkbookDataSource = useCallback(async (): Promise<string> => {
    if (syncedSourceId) return syncedSourceId;
    if (!wb) throw new Error(t('ai_sync_failed'));
    if (saveState === 'dirty' || saveState === 'saving') await saveNow();
    const result = await workbookService.syncDataSource(wb.id);
    const id = result.data_source_id;
    if (!id) throw new Error(result.message || t('ai_sync_failed'));
    setSyncedSourceId(id);
    persistSelectedDataSourceId(id);
    if (result.deduped_sources && result.deduped_sources > 0) {
      message.info(t('ai_sync_deduped', { count: result.deduped_sources }));
    }
    return id;
  }, [syncedSourceId, wb, saveState, saveNow, t]);

  const visualEmbeds = wbSettings.visual_embeds ?? [];
  const analyzeBindings = (wbSettings.analyze_bindings ?? []) as WorkbookAnalyzeBinding[];

  const persistAnalyzeBindings = useCallback(async (next: WorkbookAnalyzeBinding[]) => {
    if (!wb) return;
    try {
      const res = await workbookService.putSettings(wb.id, { analyze_bindings: next });
      setWbSettings(res.settings);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('save_error'));
    }
  }, [wb, message, t]);

  const openAnalyzeBinding = useCallback((binding: WorkbookAnalyzeBinding) => {
    const restore = binding.analyze_binding;
    setAnalyzeRestore(restore);
    setAnalyzeRestoreKey(binding.id);
    setAnalyzeTab(restore.tab ?? 'pivot');
    setPanelOpen(false);
    setAnalyzeOpen(true);
  }, []);

  const persistVisualEmbeds = useCallback(async (next: WorkbookVisualEmbed[]) => {
    if (!wb) return;
    try {
      const res = await workbookService.putSettings(wb.id, { visual_embeds: next });
      setWbSettings(res.settings);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('save_error'));
    }
  }, [wb, message, t]);

  const openCopilot = useCallback(async (
    view: 'ask' | 'formula' = 'ask',
    formulaMode: 'write' | 'explain' = 'write',
  ) => {
    setCopilotView(view);
    if (view === 'formula') setFormulaSubMode(formulaMode);
    setCopilotOpen(true);
    if (wb && !readOnly && view === 'ask') {
      try {
        await ensureWorkbookDataSource();
      } catch {
        /* ACC still includes grid tables */
      }
    }
  }, [wb, readOnly, ensureWorkbookDataSource]);

  const handleSyncAi = useCallback(async () => {
    setSyncingAi(true);
    try {
      await ensureWorkbookDataSource();
      message.success(t('ai_sync_success'));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('ai_sync_failed'));
    } finally {
      setSyncingAi(false);
    }
  }, [ensureWorkbookDataSource, message, t]);

  const openPipelineAutomation = useCallback(async () => {
    setSyncingAi(true);
    try {
      const id = await ensureWorkbookDataSource();
      router.push(`/pipelines/new?sourceId=${encodeURIComponent(id)}&fresh=1`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('pipeline_automate_failed'));
    } finally {
      setSyncingAi(false);
    }
  }, [ensureWorkbookDataSource, router, message, t]);

  const setVisibility = async (visibility: 'private' | 'project' | 'project_edit') => {
    if (!wb) return;
    try {
      const saved = await workbookService.update(wb.id, { visibility, version: versionRef.current });
      versionRef.current = saved.version;
      setWb({ ...wb, visibility });
      message.success(visibility === 'private' ? t('shared_private') : visibility === 'project_edit' ? t('shared_project_edit') : t('shared_project'));
    } catch (err) {
      message.error(err instanceof Error ? err.message : t('save_error'));
    }
  };

  const openAnalyzeFresh = (tab: AnalyzeTab) => {
    setAnalyzeRestore(null);
    setAnalyzeRestoreKey(null);
    setAnalyzeTab(tab);
    setPanelOpen(false);
    setAnalyzeOpen(true);
  };

  const moreItems: MenuEntry[] = [
    { group: t('menu_group_file'), key: 'export', icon: <Download />, label: t('export_xlsx') },
    ...(ai.available && !readOnly
      ? [{
          key: 'ai_sync',
          icon: <Cloud />,
          label: (
            <span>
              {t('ai_sync_datasource')}
              {syncedSourceId && saveState === 'dirty' ? ` (${t('ai_sync_stale')})` : ''}
            </span>
          ),
          title: t('ai_sync_datasource_tooltip'),
          group: t('menu_group_file'),
        }]
      : []),
    { group: t('menu_group_workbook'), key: 'history', icon: <History />, label: t('menu_version_history') },
    { group: t('menu_group_workbook'), key: 'governance', icon: <ShieldCheck />, label: t('menu_governance') },
    ...(isEnterpriseEdition() && !readOnly
      ? [{ group: t('menu_group_workbook'), key: 'schedule', icon: <Clock />, label: t('menu_schedule_refresh') }]
      : []),
    { group: t('menu_group_workbook'), key: 'duplicate', icon: <Copy />, label: t('duplicate') },
    ...(isEnterpriseEdition() && !readOnly
      ? [{ group: t('menu_group_workbook'), key: 'pipeline', label: t('pipeline_automate'), title: t('pipeline_automate_menu_hint') }]
      : []),
    ...(wb?.is_owner ? [{ type: 'divider' as const }, { key: 'delete', icon: <Trash2 />, label: t('delete'), danger: true }] : []),
  ];
  const onMore = async (key: string) => {
    if (!wb) return;
    if (key === 'export') {
      await exportXlsx();
      return;
    }
    if (key === 'pipeline') {
      await openPipelineAutomation();
      return;
    }
    if (key === 'ai_sync') {
      await handleSyncAi();
      return;
    }
    if (key === 'governance') {
      setGovernanceOpen(true);
      return;
    }
    if (key === 'schedule') {
      setScheduleOpen(true);
      return;
    }
    if (key === 'history') {
      if (saveState === 'dirty') await saveNow();
      setHistoryOpen(true);
    }
    if (key === 'duplicate') {
      if (saveState === 'dirty') await saveNow();
      const copy = await workbookService.duplicate(wb.id);
      router.push(`/sheets/${copy.id}`);
    }
    if (key === 'delete') {
      await workbookService.remove(wb.id);
      router.push(`/sheets?deleted=${wb.id}`);
    }
  };

  const caretOf = useCallback(
    () => document.querySelector('.wb-grid .ic-worksheet-cell-outline') ?? document.querySelector('.wb-grid'),
    []
  );

  if (loadError) {
    return (
      <AicserUi>
        <Alert variant="destructive" title={loadError} action={<Button size="sm" variant="outline" onClick={() => void load()}>{t('retry')}</Button>} />
      </AicserUi>
    );
  }
  if (!wb || !model) return <AicserUi><div className="wb-loading"><Spinner className="size-5" /></div></AicserUi>;

  const saveLabel = {
    saved: t('saved'), dirty: t('unsaved'), saving: t('saving'), conflict: t('conflict_short'), error: t('save_error_short'), gone: t('gone_short'),
  }[saveState];
  const liveCount = ranges.filter((r) => r.mode === 'live').length;
  const selectedCell = (() => {
    const v = model.getSelectedView();
    return cellRef(sheetName(v.sheet), v.row, v.column);
  })();

  const saveTone = saveState === 'error' || saveState === 'conflict' || saveState === 'gone' ? 'danger' : 'ok';

  const onFormat = (key: string) => {
    if (!model || readOnly) return;
    if (key === 'equation') {
      const view = model.getSelectedView();
      const raw = model.getCellContent(view.sheet, view.row, view.column);
      const next = raw.trim().startsWith('$') ? raw : `$${raw.trim() || 'E = mc^2'}$`;
      model.setUserInput(view.sheet, view.row, view.column, next);
      redraw();
      message.success(t('format_applied'));
      return;
    }
    const applied = applySheetFormat(model, key as SheetFormat);
    if (!applied) {
      message.info(t('format_select_smaller'));
      return;
    }
    redraw();
    message.success(t('format_applied'));
  };
  const onAnalyzeMenu = (key: string) => {
    if (key === 'formula') {
      void openCopilot('formula', 'write');
      return;
    }
    if (key === 'explain_cell') {
      void openCopilot('formula', 'explain');
      return;
    }
    if (key === 'pivot' || key === 'chart') {
      const sel = model ? selectionFromModel(model, sheetName) : null;
      if (sel) setGridSelection(sel);
      else message.info(key === 'chart' ? t('chart_select_first') : t('pivot_select_first'));
      openAnalyzeFresh(key === 'chart' ? 'chart' : 'pivot');
    }
  };

  /** The selection as rows and columns, for the sheet's own tools. */
  const at = () => {
    if (!model) return null;
    const v = model.getSelectedView();
    const [r1, c1, r2, c2] = v.range;
    return { sheet: v.sheet, row: Math.min(r1, r2), column: Math.min(c1, c2), rows: Math.abs(r2 - r1) + 1, columns: Math.abs(c2 - c1) + 1 };
  };
  const change = (fn: (m: NonNullable<typeof model>, a: NonNullable<ReturnType<typeof at>>) => void) => () => {
    const a = at();
    if (!model || !a || readOnly) return;
    try {
      fn(model, a);
      redraw();
    } catch (e) {
      message.info(e instanceof Error ? e.message : String(e));
    }
  };
  const insertImage = () => {
    pickImages(1)
      .then(([image]) => {
        const a = at();
        if (!image || !a) return;
        const embed: WorkbookVisualEmbed = { id: newVisualEmbedId(), kind: 'image', sheet_index: a.sheet, row: a.row, column: a.column, width: 320, height: 200, payload: { src: image.dataUrl, alt: image.name } };
        void persistVisualEmbeds([...visualEmbeds, embed]);
      })
      .catch((e: unknown) => message.info(e instanceof Error ? e.message : String(e)));
  };
  /** The block the person is in, for the data tools. */
  const openData = (kind: 'sort' | 'filter' | 'find' | 'split') => () => {
    if (!model || readOnly) return;
    const region = (kind === 'find' ? searchRegion : regionAt)(model as unknown as DataModel);
    if (region.rows < 2 && kind !== 'find' && kind !== 'split') return void message.info(tData('pick_table'));
    setDataTool({ kind, region, start: Math.min(Math.max(0, model.getSelectedView().column - region.column), region.columns - 1) });
    return undefined;
  };
  const data = (fn: (m: DataModel, g: Region) => string) => change((m) => {
    const g = regionAt(m as unknown as DataModel);
    message.success(fn(m as unknown as DataModel, g));
  });
  const frozen = model ? { rows: model.getFrozenRowsCount(model.getSelectedSheet()), columns: model.getFrozenColumnsCount(model.getSelectedSheet()) } : { rows: 0, columns: 0 };
  const sheetTabs: OfficeTab[] = [
    // The engine's own formatting tools are this tab; they show under it (and only then).
    { id: 'home', label: tTabs('home'), content: null },
    {
      id: 'insert',
      label: tTabs('insert'),
      content: (
        <>
          <ToolGroup label={t('menu_group_analyze')}>
            <ToolButton label={t('chart')} onClick={() => onAnalyzeMenu('chart')}><BarChart3 /></ToolButton>
            <ToolButton label={t('pivot_table')} onClick={() => onAnalyzeMenu('pivot')}><Table2 /></ToolButton>
            <ToolButton label={tTabs('image')} onClick={insertImage}><ImagePlus /></ToolButton>
            <ToolButton label={t('format_equation')} onClick={() => onFormat('equation')}><Sigma /></ToolButton>
          </ToolGroup>
          {ai.available ? (
            <ToolGroup label={t('menu_group_formulas')} last>
              <ToolButton label={t('formula_button')} onClick={() => onAnalyzeMenu('formula')}><Lightbulb /></ToolButton>
              <ToolButton label={t('formula_explain_menu')} onClick={() => onAnalyzeMenu('explain_cell')}><BookOpen /></ToolButton>
            </ToolGroup>
          ) : null}
        </>
      ),
    },
    {
      id: 'data',
      label: tTabs('data'),
      content: (
        <>
          <ToolGroup label={t('menu_group_data')}>
            <Button size="sm" variant="ghost" aria-label={t('insert_data')} onClick={() => setDialog({})}><Upload /> {t('insert_data')}</Button>
            <ToolButton label={t('data_ranges')} pressed={panelOpen} onClick={() => setPanelOpen((o) => !o)}><Database /></ToolButton>
            {liveCount ? <ToolButton label={t('refresh_all')} onClick={() => void refreshAll()}><RefreshCw /></ToolButton> : null}
          </ToolGroup>
          <ToolGroup label={tData('tools')}>
            <ToolButton label={tData('sort')} onClick={openData('sort')}><ArrowDownAZ /></ToolButton>
            <ToolButton label={tData('filter')} onClick={openData('filter')}><ListFilter /></ToolButton>
            <ToolButton label={tData('show_all')} onClick={data((m) => tData('shown_again', { count: showAllRows(m) }))}><ListRestart /></ToolButton>
            <ToolButton label={tFind('title')} onClick={openData('find')}><Search /></ToolButton>
            <ToolButton label={tData('duplicates')} onClick={data((m, g) => tData('removed', { count: removeDuplicates(m, g, looksLikeHeader(m, g)) }))}><CopyMinus /></ToolButton>
            <ToolButton label={tData('trim')} onClick={data((m, g) => tData('tidied', { count: trimSpaces(m, g) }))}><RemoveFormatting /></ToolButton>
            <ToolButton label={tData('split')} onClick={openData('split')}><Columns2 /></ToolButton>
          </ToolGroup>
          <ToolGroup label={t('format_group_table')} last>
            <ToolButton label={t('format_header')} onClick={() => onFormat('header')}><PanelTop /></ToolButton>
            <ToolButton label={t('format_banded')} onClick={() => onFormat('banded')}><Rows3 /></ToolButton>
            <ToolButton label={t('format_totals')} onClick={() => onFormat('totals')}><PanelBottom /></ToolButton>
          </ToolGroup>
        </>
      ),
    },
    {
      id: 'layout',
      label: tTabs('layout'),
      content: (
        <>
          <ToolGroup label={tTabs('rows_columns')}>
            <ToolButton label={tTabs('row_above')} onClick={change((m, a) => m.insertRows(a.sheet, a.row, a.rows))}><ArrowUpToLine /></ToolButton>
            <ToolButton label={tTabs('row_below')} onClick={change((m, a) => m.insertRows(a.sheet, a.row + a.rows, a.rows))}><ArrowDownToLine /></ToolButton>
            <ToolButton label={tTabs('column_left')} onClick={change((m, a) => m.insertColumns(a.sheet, a.column, a.columns))}><ArrowLeftToLine /></ToolButton>
            <ToolButton label={tTabs('column_right')} onClick={change((m, a) => m.insertColumns(a.sheet, a.column + a.columns, a.columns))}><ArrowRightToLine /></ToolButton>
            <ToolButton label={tTabs('delete_row')} onClick={change((m, a) => m.deleteRows(a.sheet, a.row, a.rows))}><TableRowsSplit /></ToolButton>
            <ToolButton label={tTabs('delete_column')} onClick={change((m, a) => m.deleteColumns(a.sheet, a.column, a.columns))}><TableColumnsSplit /></ToolButton>
          </ToolGroup>
          <ToolGroup label={tTabs('view')} last>
            <ToolButton label={tTabs('freeze_rows')} pressed={frozen.rows > 0} onClick={change((m, a) => m.setFrozenRowsCount(a.sheet, frozen.rows > 0 ? 0 : a.row === 1 ? 1 : a.row - 1))}><PanelTopDashed /></ToolButton>
            <ToolButton label={tTabs('freeze_columns')} pressed={frozen.columns > 0} onClick={change((m, a) => m.setFrozenColumnsCount(a.sheet, frozen.columns > 0 ? 0 : a.column === 1 ? 1 : a.column - 1))}><PanelLeftDashed /></ToolButton>
            <ToolButton label={tTabs('gridlines')} pressed={model ? model.getShowGridLines(model.getSelectedSheet()) : true} onClick={change((m, a) => m.setShowGridLines(a.sheet, !m.getShowGridLines(a.sheet)))}><Grid3x3 /></ToolButton>
            <ToolButton label={t('format_wrap')} onClick={() => onFormat('wrap')}><WrapText /></ToolButton>
          </ToolGroup>
        </>
      ),
    },
  ];

  return (
    <AicserUi>
    <AicserCaret active={aicserWorking} target={caretOf} />
    <div className="wb-editor">
      <DocumentToolbar
        title={title}
        titleReadOnly={readOnly}
        titleAriaLabel={t('title_label')}
        fileType="sheet"
        fileId={wb.id}
        onBack={() => router.push('/sheets')}
        backLabel={t('back_to_sheets')}
        titlePlaceholder={t('untitled')}
        onTitleChange={(v) => { setTitle(v); markDirty(); }}
        onTitleBlur={() => { if (!title.trim()) setTitle(wb.title); }}
        saveLabel={readOnly ? undefined : saveLabel}
        saveTone={saveTone}
        saveTooltip={saveState === 'error' ? `${t('save_error')} ${saveProblem || t('save_retrying')}` : undefined}
        viewOnly={readOnly}
        viewOnlyLabel={t('view_only')}
        menuRow={(
          <div className="flex flex-wrap items-center gap-2">
            {ai.available && wb ? (
              // The Agent, working on this workbook: it reads and writes sheets, formats and checks them.
              // ⌘J and the formula helper stay the quick, one-step assistant.
              <AicserUi>
                <AskAicserSheet
                  shortcut={false}
                  surface={{ kind: 'sheet', id: wb.id, title: wb.title }}
                  getContext={() => (activeSheetName ? { where: `the sheet ${activeSheetName}` } : {})}
                  onBeforeRun={async () => {
                    await saveNow();
                  }}
                  onChanged={() => load()}
                  onPresence={setAicserWorking}
                  placeholder="Ask about this workbook, or ask for work: a cleaned table, formulas, a summary sheet from your data, formatting. Aicser checks what it writes."
                />
              </AicserUi>
            ) : null}
          </div>
        )}
        actions={(
          <>
            {wbSettings.parameters.length ? (
              <div className="wb-param-bar flex flex-wrap items-center gap-1">
                {wbSettings.parameters.map((p) => (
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
            <LivePeers room={room} />
            <DashboardCollabCommentsPanel
              dashboardId={wb.id}
              apiRoot="/api/workbooks"
              open={commentsOpen}
              onOpenChange={setCommentsOpen}
              selectedWidgetId={selectedRef ?? selectedCell}
              widgetTitle={(ref) => ref}
              canModerate={!readOnly}
              triggerSize="middle"
              anchorTerms={{
                attach: (name) => t('comment_attach_cell', { cell: name }),
                on: t('comment_on_cell'),
                only: t('comment_only_cell'),
                selected: t('comment_selected_cell'),
              }}
            />
            {!readOnly ? (
              <MenuButton
                items={[
                  { key: 'private', icon: wb.visibility === 'private' ? <Check /> : <Lock />, label: t('share_private') },
                  { key: 'project', icon: wb.visibility === 'project' ? <Check /> : <Users />, label: t('share_project') },
                  { key: 'project_edit', icon: wb.visibility === 'project_edit' ? <Check /> : <Users />, label: t('share_project_edit') },
                ]}
                onSelect={(key) => void setVisibility(key as 'private' | 'project' | 'project_edit')}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button variant="outline" size="icon" aria-label={t('share')}>
                      {wb.visibility !== 'private' ? <Users /> : <Lock />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('share')}</TooltipContent>
                </Tooltip>
              </MenuButton>
            ) : null}
            <MenuButton items={moreItems} onSelect={(key) => void onMore(key)}>
              <Button variant="outline" size="icon" aria-label={t('more')}>
                <MoreHorizontal />
              </Button>
            </MenuButton>
          </>
        )}
      />

      {saveState === 'gone' ? (
        <Alert
          variant="warning"
          title={t('gone')}
          action={
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => void restoreDeleted()}>{t('gone_restore')}</Button>
              <Button size="sm" onClick={() => void saveAsNew()}>{t('gone_save_new')}</Button>
            </div>
          }
        />
      ) : null}
      {saveState === 'conflict' ? (
        <Alert variant="warning" title={t('conflict')} action={<Button size="sm" variant="outline" onClick={() => void load()}>{t('reload')}</Button>} />
      ) : null}
      {readOnly ? (
        <Alert variant="info" title={t('read_only')}
          action={<Button size="sm" variant="outline" onClick={() => void onMore('duplicate')}>{t('make_copy')}</Button>} />
      ) : null}

      {wbSettings.certification.status === 'approved' ? (
        <div className="wb-meta-strip" aria-label={t('meta_strip')}>
          <span className="text-sm text-green-700 dark:text-green-400">{t('governance_cert_approved_badge')}</span>
        </div>
      ) : null}

      {dataTool && model && (dataTool.kind === 'sort' || dataTool.kind === 'filter') ? (
        <SortFilterDialog model={model as unknown as DataModel} region={dataTool.region} kind={dataTool.kind} start={dataTool.start} onDone={(m) => { redraw(); markDirty(); message.success(m); }} onClose={() => setDataTool(null)} />
      ) : null}
      {dataTool && model && dataTool.kind === 'find' ? (
        <FindDialog
          model={model as unknown as DataModel}
          region={dataTool.region}
          onGo={(hit) => { model.setSelectedCell(hit.row, hit.column); model.setTopLeftVisibleCell(Math.max(1, hit.row - 4), Math.max(1, hit.column - 2)); redraw(); }}
          onDone={(m) => { redraw(); markDirty(); message.success(m); }}
          onClose={() => setDataTool(null)}
        />
      ) : null}
      {dataTool && model && dataTool.kind === 'split' ? (
        <SplitDialog
          onSplit={(separator) => {
            const done = splitColumn(model as unknown as DataModel, { ...dataTool.region, column: model.getSelectedView().column, columns: 1 }, separator);
            redraw();
            if (done) markDirty();
            message[done ? 'success' : 'info'](tData(done ? 'split_done' : 'split_blocked'));
          }}
          onClose={() => setDataTool(null)}
        />
      ) : null}
      {readOnly ? null : <OfficeTabs label={tTabs('tools')} tabs={sheetTabs} onTab={(id, folded) => setEngineTools(id === 'home' && !folded)} />}

      <div className={`wb-body${panelOpen || analyzeOpen ? ' wb-body--panel' : ''}${analyzeOpen ? ' wb-body--analyze' : ''}`}>
        <style>{sheetStyles}</style>
        <div
          ref={setGridEl}
          className={`wb-grid${isDarkMode ? ' wb-grid--dark' : ''}${engineTools ? '' : ' wb-grid--tools-away'}`}
          onDoubleClick={() => {
            if (!model || readOnly) return;
            const v = model.getSelectedView();
            const hit = findAnalyzeBindingAt(analyzeBindings, v.sheet, v.row, v.column);
            if (hit) openAnalyzeBinding(hit);
          }}
          onPaste={readOnly ? undefined : (e) => {
            const item = e.clipboardData?.items?.[0];
            if (!item || item.kind !== 'file' || !item.type.startsWith('image/')) return;
            const file = item.getAsFile();
            if (!file || !model) return;
            e.preventDefault();
            const reader = new FileReader();
            reader.onload = () => {
              const v = model.getSelectedView() as { sheet: number; row: number; column: number };
              const embed: WorkbookVisualEmbed = {
                id: newVisualEmbedId(),
                kind: 'image',
                sheet_index: v.sheet,
                row: v.row,
                column: v.column,
                width: 320,
                height: 200,
                payload: { src: String(reader.result), alt: file.name },
              };
              void persistVisualEmbeds([...visualEmbeds, embed]);
            };
            reader.readAsDataURL(file);
          }}
        >
          {grid}
          <SheetMath model={model} />
          <SheetVisualEmbeds
            embeds={visualEmbeds}
            activeSheetIndex={model?.getSelectedSheet?.() ?? 0}
            gridHost={gridEl}
            readOnly={readOnly}
            onRemove={(id) => void persistVisualEmbeds(visualEmbeds.filter((x) => x.id !== id))}
            onOpenChart={(embed) => {
              if (readOnly) return;
              const binding = embed.payload.analyzeBinding as SheetAnalyzeRestore | undefined;
              if (!binding) {
                message.info(t('chart_embed_legacy'));
                return;
              }
              setAnalyzeRestore(binding);
              setAnalyzeRestoreKey(embed.id);
              setAnalyzeTab(binding.tab ?? 'chart');
              setPanelOpen(false);
              setAnalyzeOpen(true);
            }}
          />
        </div>
        {analyzeOpen ? (
          <SheetAnalyzePanel
            tab={analyzeTab}
            onTabChange={setAnalyzeTab}
            onClose={() => {
              setAnalyzeOpen(false);
              setAnalyzeRestore(null);
              setAnalyzeRestoreKey(null);
            }}
            restore={analyzeRestore}
            restoreKey={analyzeRestoreKey}
            model={model}
            ranges={ranges}
            sheetName={sheetName}
            gridSelection={gridSelection}
            readOnly={readOnly}
            workbookId={wb.id}
            workbookTitle={title || wb.title}
            onTableInserted={(anchor) => {
              markDirty();
              redraw();
              const m = modelRef.current;
              if (!m || !anchor) return;
              m.setSelectedSheet(anchor.sheet);
              m.setSelectedCell(anchor.row, anchor.column);
              m.setSelectedRange(
                anchor.row,
                anchor.column,
                anchor.row + Math.max(anchor.height, 1) - 1,
                anchor.column + Math.max(anchor.width, 1) - 1,
              );
              m.setTopLeftVisibleCell(Math.max(1, anchor.row - 1), Math.max(1, anchor.column - 1));
            }}
            onRefreshRange={async (r) => {
              await refreshRange(r);
              redraw();
            }}
            onPivotInserted={({ sheet, row, column, width, height, analyzeBinding }) => {
              const entry: WorkbookAnalyzeBinding = {
                id: newAnalyzeBindingId(),
                kind: 'pivot',
                sheet_index: sheet,
                row,
                column,
                width,
                height,
                analyze_binding: analyzeBinding,
              };
              const withoutOverlap = analyzeBindings.filter(
                (b) =>
                  !(
                    b.sheet_index === sheet
                    && b.row === row
                    && b.column === column
                  ),
              );
              void persistAnalyzeBindings([...withoutOverlap, entry]);
            }}
            onInsertVisualChart={({ chartType, chartData, title, placement, analyzeBinding }) => {
              if (!model) return;
              const { sheet, row, column } = resolveSheetWriteAnchor(model, placement, gridSelection, t('chart'));
              const embed: WorkbookVisualEmbed = {
                id: newVisualEmbedId(),
                kind: 'chart',
                sheet_index: sheet,
                row,
                column,
                width: 440,
                height: 280,
                payload: { chartType, chartData, title, analyzeBinding },
              };
              void persistVisualEmbeds([...visualEmbeds, embed]);
            }}
          />
        ) : null}
        {panelOpen && !analyzeOpen ? (
          <DataRangesPanel
            ranges={ranges}
            sheetName={sheetName}
            refreshing={refreshing}
            readOnly={readOnly}
            onClose={() => setPanelOpen(false)}
            onGoTo={goTo}
            onRefresh={(r) => void refreshRange(r)}
            onEdit={(r) => setDialog({ edit: r })}
            onUnlink={unlinkRange}
            empty={!readOnly ? (
              <Empty
                description={t('ranges_empty')}
                action={<Button onClick={() => setDialog({})}><Plus />{t('insert_data')}</Button>}
              />
            ) : <Empty description={t('ranges_empty_view')} />}
          />
        ) : null}
      </div>

      <DataRangeDialog
        open={dialog !== null}
        anchorLabel={dialog?.edit ? areaRef(sheetName(dialog.edit.sheet), dialog.edit) : selectedCell}
        dataSources={sourceOptions}
        defaultSourceId={ranges[ranges.length - 1]?.data_source_id ?? null}
        aiAvailable={ai.available}
        initial={dialog?.edit && dialog.edit.data_source_id && dialog.edit.sql ? {
          dataSourceId: dialog.edit.data_source_id, sourceName: dialog.edit.source_name ?? '', sql: dialog.edit.sql, name: dialog.edit.name ?? '',
        } : null}
        onCancel={() => setDialog(null)}
        onSubmit={insertRange}
      />
      <WorkbookHistoryDrawer
        open={historyOpen}
        workbookId={wb.id}
        canRestore={!readOnly}
        themeVariables={themeVariables}
        dark={isDarkMode}
        onClose={() => setHistoryOpen(false)}
        onRestored={() => void load()}
      />
      <WorkbookGovernanceDrawer
        open={governanceOpen}
        workbookId={wb.id}
        canEdit={!readOnly}
        settings={wbSettings}
        onClose={() => setGovernanceOpen(false)}
        onSettingsChange={(s) => {
          setWbSettings(s);
          setParamValues((prev) => ({ ...defaultParamValues(s.parameters), ...prev }));
        }}
      />
      <WorkbookScheduleDialog
        open={scheduleOpen}
        workbookId={wb.id}
        canEdit={!readOnly}
        defaultRunParameters={paramValues}
        onClose={() => setScheduleOpen(false)}
        onAfterRun={() => void load()}
      />
      <SurfaceInlineAsk
        open={inlineAskOpen}
        anchor={gridEl}
        scopeLabel={gridSelection?.label ?? selectedCell}
        onClose={() => setInlineAskOpen(false)}
        onSubmit={(question: string) => {
          setPendingQuestion({
            id: Date.now(),
            text: tAsk('inline_question', { scope: gridSelection?.label ?? selectedCell, question }),
          });
          setCopilotView('ask');
          setCopilotOpen(true);
        }}
      />
      <SurfaceCopilotDrawer
        title={t('ai_copilot')}
        open={copilotOpen}
        pendingQuestion={pendingQuestion}
        onClose={() => setCopilotOpen(false)}
        width={400}
        placeholder={tSurface('workbook_cleaning_hint')}
        surfaceContext={sheetCopilotContext}
        projectId={wb?.project_id ?? (projectId != null ? String(projectId) : undefined)}
        dataSourceId={syncedSourceId ?? ranges[0]?.data_source_id ?? undefined}
        copilotView={copilotView}
        onCopilotViewChange={setCopilotView}
        formulaSubMode={formulaSubMode}
        sheetFormula={
          ai.available && !readOnly
            ? {
                model,
                ranges,
                sheetName,
                activeCellLabel: selectedCell,
                workbookId: String(wb.id),
                onSheetChanged: () => {
                  markDirty();
                  redraw();
                },
                onCellNotePosted: () => setCommentsOpen(true),
              }
            : undefined
        }
        onApplyActions={async (actions: SurfaceAgentAction[]) => {
          const m = modelRef.current;
          const change = actions.find((a): a is SurfaceSheetChanges => a.type === 'sheet_changes');
          if (!m || !change) return undefined;
          // One undo for the whole set: the workbook, its live ranges and charts as they were.
          const before = { doc: m.toBytes(), ranges: rangesRef.current, embeds: visualEmbeds };
          const n = await applySheetChanges(change, {
            model: m,
            insertRangeAt: (req, at) => insertRange(req, at),
            sourceName: (id) => sourceOptions.find((o) => o.value === id)?.label ?? '',
            visualEmbeds,
            persistVisualEmbeds,
          });
          if (!n) return undefined;
          m.evaluate();
          markDirty();
          redraw();
          message.success(t('ai_actions_applied', { count: n }));
          return async () => {
            const restored = Model.from_bytes(before.doc, LANGUAGE);
            installWrapFit(restored);
            modelRef.current = restored;
            setModel(restored);
            setRanges(before.ranges);
            await persistVisualEmbeds(before.embeds);
            markDirty();
            redraw();
          };
        }}
      />
    </div>
    </AicserUi>
  );
}

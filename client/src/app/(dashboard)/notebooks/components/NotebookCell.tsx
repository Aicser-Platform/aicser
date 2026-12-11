'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import React, { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import MarkdownRenderer from '@/components/ui/markdown/MarkdownRenderer';
import {
  ArrowDown, ArrowUp, BarChart3, Clock, Code, Database, Download, FileText, LayoutDashboard,
  Library, MoreHorizontal, Play, Square, Table2, Trash2,
} from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { useTranslations } from 'next-intl';
import type { ChartSpec, NotebookCell as Cell, CellType } from '@/services/notebookService';
import { CellControls, CellInput, type Control } from './CellControls';
import { CellOutputView, type OutputAction } from './CellOutputView';
import { NotebookChart, defaultAgg } from './NotebookChart';
import { PivotView } from './PivotView';
import { AGGS } from './chartShape';
import { PivotFieldsPanel, emptyPivotLayout } from '@/components/analytics/PivotFieldsPanel';
import { layoutToPivotSpec } from '@/components/analytics/pivotFieldLayout';
import type { PivotFieldLayout } from '@/components/analytics/pivotFieldLayout';
import { bindModelSchema, defineNotebookThemes, registerSqlCompletion, schemaFor } from './sqlCompletion';
import { openCall, registerPythonCompletion } from './pythonCompletion';
import { registerInlineAi } from './inlineAi';
import { activeSlashLine, BlockSlashMenu } from './BlockSlashMenu';

const Editor = dynamic(() => import('@monaco-editor/react'), { ssr: false });

export type ResultInfo = { name: string; columns: string[]; rows?: number };
export type EditorHandle = { focus: () => void; insert: (text: string) => void; /** Where the cursor is in the source. */ offset?: () => number | null };
export type CellAction = 'copy' | 'cut' | 'paste' | 'split' | 'merge';

export const TYPE_ICON: Record<CellType, React.ReactNode> = {
  sql: <Database className="size-3.5" />,
  python: <Code className="size-3.5" />,
  markdown: <FileText className="size-3.5" />,
  chart: <BarChart3 className="size-3.5" />,
  pivot: <Table2 className="size-3.5" />,
};

/** A small labelled control, so chart and pivot settings read as a form, not a row of boxes. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="nb-field">
      <span className="nb-field__label">{label}</span>
      {children}
    </label>
  );
}

const LINE = 19;

type Props = {
  cell: Cell;
  index: number;
  count: number;
  readOnly: boolean;
  running: boolean;
  /** Selected in command mode (keyboard navigation). */
  selected?: boolean;
  /** Something else is running, so this cell waits its turn. */
  busy: boolean;
  dark: boolean;
  execCount?: number;
  stale: boolean;
  dataSources: Array<{ value: string; label: string }>;
  results: ResultInfo[];
  chartData?: { columns: string[]; rows: unknown[][]; row_count?: number } | null;
  /** For a chart whose data isn't loaded: the cell that makes it, if any. */
  chartProducer?: { id: string; name: string } | null;
  liveImages?: string[];
  /** Printed so far, while it runs. */
  liveText?: string;
  /** The controls (ipywidgets) it shows. */
  controls?: Control[];
  onControl?: (id: string, value: unknown) => void;
  /** Its Python is waiting for an input(). */
  asking?: { prompt: string; answer: (text: string) => void } | null;
  canMerge?: boolean;
  onCellAction?: (action: CellAction) => void;
  aiAvailable: boolean;
  onChange: (patch: Partial<Cell>) => void;
  onPickChartSource: (from: string) => void;
  onRun: (advance: boolean) => void;
  /** Alt+Enter: run, then insert a new cell below. */
  onRunInsert?: () => void;
  /** Esc from the editor: leave editing, keep the cell selected (command mode). */
  onEscape?: () => void;
  onSaveNow?: () => void;
  onStop: () => void;
  onRunRange: (range: 'above' | 'below') => void;
  onRunCell: (id: string) => void;
  onDelete: () => void;
  onMove: (delta: -1 | 1) => void;
  onAskAi: (prompt: string) => Promise<void>;
  onOutputAction: (action: OutputAction) => void;
  onFocus: () => void;
  /** Charts and pivots: save to the chart library or add to a dashboard, with their data. */
  onPublish?: (target: 'library' | 'dashboard') => void;
  registerEditor: (handle: EditorHandle | null) => void;
  /** Notion-style slash menu: turn empty text block or insert below. */
  onSlashBlock?: (type: CellType) => void;
};

export function NotebookCell(props: Props) {
  const { cell, readOnly, running, dark, onChange } = props;
  const t = useTranslations('notebooks');
  const [editingText, setEditingText] = useState(!cell.source && cell.type === 'markdown');
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [height, setHeight] = useState(Math.min(Math.max((cell.source || '').split('\n').length, 1), 30) * LINE + 12);
  const runRef = useRef(props.onRun);
  const keys = { insert: props.onRunInsert, escape: props.onEscape, save: props.onSaveNow, split: () => props.onCellAction?.('split') };
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const editorRef = useRef<import('monaco-editor').editor.IStandaloneCodeEditor | null>(null);
  useEffect(() => {
    runRef.current = props.onRun;
  });

  const code = cell.type === 'sql' || cell.type === 'python';

  // Table and column suggestions follow the data the cell reads.
  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (cell.type !== 'sql' || !model) return;
    const uri = model.uri.toString();
    if (!cell.data_source_id) {
      bindModelSchema(uri, null);
      return;
    }
    let live = true;
    void schemaFor(cell.data_source_id).then((schema) => { if (live) bindModelSchema(uri, schema); });
    return () => { live = false; };
  }, [cell.type, cell.data_source_id]);

  useEffect(() => () => props.registerEditor(null), []); // eslint-disable-line react-hooks/exhaustive-deps
  // The code changed elsewhere (someone editing with you, Aicser, a restore): only the changed stretch is replaced,
  // so this person's cursor and undo stay where they are.
  useEffect(() => {
    const model = editorRef.current?.getModel();
    if (!model) return;
    const from = model.getValue();
    const to = cell.source;
    if (from === to) return;
    let start = 0;
    const most = Math.min(from.length, to.length);
    while (start < most && from[start] === to[start]) start += 1;
    let end = 0;
    while (end < most - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end += 1;
    const a = model.getPositionAt(start);
    const b = model.getPositionAt(from.length - end);
    model.pushEditOperations([], [{ range: { startLineNumber: a.lineNumber, startColumn: a.column, endLineNumber: b.lineNumber, endColumn: b.column }, text: to.slice(start, to.length - end) }], () => null);
  }, [cell.source]);
  useEffect(() => {
    if (cell.type !== 'markdown' || readOnly) return;
    props.registerEditor({ focus: () => setEditingText(true), insert: () => undefined });
  }, [cell.type, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps

  const publishable = (cell.type === 'chart' || cell.type === 'pivot') && Boolean(cell.chart?.from) && Boolean(props.onPublish);
  // Same exports as the chart library and dashboards: screen PNG, print-quality PNG, vector SVG.
  const downloadChart = async (type: 'png' | 'png-print' | 'svg') => {
    const el = document.querySelector(`[data-cell-id="${cell.id}"] .nb-chart-canvas`) as HTMLElement | null;
    const echarts = await import('echarts');
    const chart = el ? echarts.getInstanceByDom(el) : undefined;
    if (!chart) return;
    const { exportChartInstance } = await import('@/app/(dashboard)/dashboards/services/exportChartImageService');
    const title = (cell.chart as { title?: string } | undefined)?.title || cell.name || 'Chart';
    await exportChartInstance(chart, title, type);
  };
  const handleMore = (key: string) => {
    if (key === 'library' || key === 'dashboard') props.onPublish?.(key);
    if (key.startsWith('img:')) void downloadChart(key.slice(4) as 'png' | 'png-print' | 'svg');
    if (key === 'above' || key === 'below') props.onRunRange(key);
    if (key === 'up') props.onMove(-1);
    if (key === 'down') props.onMove(1);
    if (key === 'delete') props.onDelete();
  };

  const askAi = async () => {
    if (!aiPrompt.trim()) return;
    setAiBusy(true);
    try {
      await props.onAskAi(aiPrompt.trim());
      setAiOpen(false);
      setAiPrompt('');
    } finally {
      setAiBusy(false);
    }
  };

  const spec: ChartSpec = cell.chart || {};
  const source = props.results.find((r) => r.name === spec.from);
  const columns = source?.columns ?? props.chartData?.columns ?? [];
  const colOptions = columns.map((c) => ({ value: c, label: c }));
  // Split by a grouping, never by the value being summed or the x axis itself, and only a column
  // with few enough distinct values to read as separate series (≤ 30).
  const splitOptions = React.useMemo(() => {
    const data = props.chartData;
    return columns
      .filter((c) => c !== spec.x && !(spec.y ?? []).includes(c))
      .filter((c) => {
        if (!data) return true;
        const i = data.columns.indexOf(c);
        if (i < 0) return true;
        const seen = new Set<string>();
        for (const r of data.rows.slice(0, 2000)) {
          seen.add(String(r[i]));
          if (seen.size > 30) return false;
        }
        return true;
      })
      .map((c) => ({ value: c, label: c }));
  }, [columns, spec.x, spec.y, props.chartData]);
  const pivotTableRows = props.chartData?.rows ?? [];
  const pivotLayout = React.useMemo((): PivotFieldLayout => ({
    ...emptyPivotLayout,
    rows: spec.rows ?? [],
    columns: spec.columns ?? [],
    values: spec.values ?? [],
    filters: spec.filters ?? [],
    filterValues: spec.filterValues ?? {},
    agg: spec.agg && spec.agg !== 'none' ? spec.agg : 'sum',
    valueAggs: (spec.valueAggs as PivotFieldLayout['valueAggs']) ?? {},
  }), [spec.rows, spec.columns, spec.values, spec.filters, spec.filterValues, spec.agg, spec.valueAggs]);
  const pivotFieldLabels = React.useMemo(() => ({
    fieldsTitle: t('pivot_fields_title'),
    fieldsHint: t('pivot_hint'),
    zoneRows: t('pivot_rows'),
    zoneColumns: t('pivot_columns'),
    zoneValues: t('pivot_values'),
    zoneFilters: t('pivot_filters'),
    summarize: t('summarize'),
    addToRow: t('pivot_rows'),
    addToColumn: t('pivot_columns'),
    addToValues: t('pivot_values'),
    addToFilters: t('pivot_filters'),
    filterAll: t('all'),
    dragHint: '—',
    aggLabel: (agg: string) => t(`agg_${agg}`),
  }), [t]);
  const runnable = cell.type === 'sql' ? Boolean(cell.data_source_id && cell.source.trim()) : cell.type === 'python' ? Boolean(cell.source.trim()) : false;

  return (
    <AicserUi>
    <section
      className={`nb-cell nb-cell--${cell.type}${running ? ' nb-cell--running' : ''}${props.stale ? ' nb-cell--stale' : ''}${props.selected ? ' nb-cell--selected' : ''}`}
      aria-label={t(`type_${cell.type}`)}
      data-cell-id={cell.id}
      onFocusCapture={props.onFocus}
      onMouseDown={() => props.onEscape?.()}
    >
      <div className={`nb-cell__shell${code ? ' nb-cell__shell--code' : ''}`}>
        {code ? (
          <div className="nb-cell__gutter">
            <Tooltip>
              <TooltipTrigger asChild>
              <button
                type="button"
                className="nb-cell__gutter-run"
                disabled={!runnable || props.busy}
                aria-label={t('run')}
                onClick={() => props.onRun(false)}
              >
                {running ? (
                  <span className="nb-cell__count" title={t('run_count_help')}>[*]</span>
                ) : props.execCount ? (
                  <>
                    <span className="nb-cell__count" title={t('run_count_help')}>{`[${props.execCount}]`}</span>
                    <Play className="nb-cell__again size-3.5" aria-hidden />
                  </>
                ) : (
                  <Play className="size-3.5" />
                )}
              </button>
              </TooltipTrigger>
              <TooltipContent>{t('run_cell_keys')}</TooltipContent>
            </Tooltip>
          </div>
        ) : null}
        <div className="nb-cell__main">
      <header className="nb-cell__bar">
        <div className="flex flex-wrap items-center gap-1.5">
          <Badge variant="secondary" className="gap-1">{TYPE_ICON[cell.type]}{t(`type_${cell.type}`)}</Badge>
          {cell.type === 'sql' ? (
            <Combobox
              size="sm"
              className={`min-w-[180px] ${cell.data_source_id && !props.dataSources.some((d) => d.value === cell.data_source_id) ? 'ring-1 ring-amber-500' : ''}`}
              placeholder={cell.data_source_id ? t('data_unavailable') : t('choose_data')}
              value={cell.data_source_id || undefined}
              options={props.dataSources}
              disabled={readOnly}
              onChange={(v) => onChange({ data_source_id: v })}
              aria-label={t('choose_data')}
            />
          ) : null}
          {cell.type === 'sql' ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="inline-flex items-center gap-1">
                  <span className="text-xs text-muted-foreground">{t('as')}</span>
                  <Input
                    className="h-7 w-[130px]"
                    value={cell.name || ''}
                    disabled={readOnly}
                    onChange={(e) => onChange({ name: e.target.value.replace(/[^A-Za-z0-9_]/g, '').replace(/^[0-9]+/, '').slice(0, 40) || null })}
                    aria-label={t('result_name')}
                  />
                </span>
              </TooltipTrigger>
              <TooltipContent>{t('result_name_help')}</TooltipContent>
            </Tooltip>
          ) : null}
          {props.stale ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant="warning"><Clock />{t('stale')}</Badge>
              </TooltipTrigger>
              <TooltipContent>{t('stale_help')}</TooltipContent>
            </Tooltip>
          ) : null}
        </div>
        <div className="flex items-center gap-1">
          {!readOnly ? (
            <span className="nb-cell__hover-tools nb-cell__secondary">
              <Tooltip>
                <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" disabled={props.index === 0} aria-label={t('move_up')} onClick={() => props.onMove(-1)}><ArrowUp /></Button>
                </TooltipTrigger>
                <TooltipContent>{t('move_up')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" disabled={props.index === props.count - 1} aria-label={t('move_down')} onClick={() => props.onMove(1)}><ArrowDown /></Button>
                </TooltipTrigger>
                <TooltipContent>{t('move_down')}</TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                <Button size="icon-sm" variant="ghost" className="text-destructive" aria-label={t('delete_cell')} onClick={() => props.onDelete()}><Trash2 /></Button>
                </TooltipTrigger>
                <TooltipContent>{t('delete_cell')}</TooltipContent>
              </Tooltip>
            </span>
          ) : null}
          {code && props.aiAvailable && !readOnly ? (
            <span className={aiOpen ? undefined : 'nb-cell__secondary'}>
              <Button size="sm" variant={aiOpen ? 'outline' : 'ghost'} onClick={() => setAiOpen((v) => !v)}>
                <AicserAvatar size={14} active={aiOpen} />
                {t('ask_ai')}
              </Button>
            </span>
          ) : null}
          {code ? (
            running ? (
              <Button size="sm" variant="destructive" onClick={props.onStop}><Square />{t('stop')}</Button>
            ) : null
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="nb-cell__secondary" aria-label={t('cell_menu')}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {publishable ? (
                <>
                  <DropdownMenuItem onSelect={() => handleMore('library')}><Library />{t('save_to_library')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => handleMore('dashboard')}><LayoutDashboard />{t('add_to_dashboard')}</DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              ) : null}
              {cell.type === 'chart' ? (
                <>
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><Download />{t('download_chart')}</DropdownMenuSubTrigger>
                    <DropdownMenuSubContent>
                      <DropdownMenuItem onSelect={() => handleMore('img:png')}>PNG</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleMore('img:png-print')}>{t('download_png_print')}</DropdownMenuItem>
                      <DropdownMenuItem onSelect={() => handleMore('img:svg')}>{t('download_svg')}</DropdownMenuItem>
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSeparator />
                </>
              ) : null}
              <DropdownMenuItem disabled={props.index === 0 || props.busy} onSelect={() => handleMore('above')}>{t('run_above')}</DropdownMenuItem>
              <DropdownMenuItem disabled={props.busy} onSelect={() => handleMore('below')}>{t('run_below')}</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={props.index === 0 || readOnly} onSelect={() => handleMore('up')}><ArrowUp />{t('move_up')}</DropdownMenuItem>
              <DropdownMenuItem disabled={props.index === props.count - 1 || readOnly} onSelect={() => handleMore('down')}><ArrowDown />{t('move_down')}</DropdownMenuItem>
              {readOnly ? null : (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => props.onCellAction?.('copy')}>{t('copy_cell')}<kbd className="ml-auto text-xs text-muted-foreground">C</kbd></DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => props.onCellAction?.('cut')}>{t('cut_cell')}<kbd className="ml-auto text-xs text-muted-foreground">X</kbd></DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => props.onCellAction?.('paste')}>{t('paste_cell')}<kbd className="ml-auto text-xs text-muted-foreground">V</kbd></DropdownMenuItem>
                  {code && !cell.collapsed ? <DropdownMenuItem onSelect={() => props.onCellAction?.('split')}>{t('split_cell')}</DropdownMenuItem> : null}
                  {props.canMerge ? <DropdownMenuItem onSelect={() => props.onCellAction?.('merge')}>{t('merge_cell')}</DropdownMenuItem> : null}
                  {code ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuItem onSelect={() => onChange({ collapsed: !cell.collapsed })}>{t(cell.collapsed ? 'show_code' : 'hide_code')}</DropdownMenuItem>
                      {cell.output ? <DropdownMenuItem onSelect={() => onChange({ output_hidden: !cell.output_hidden })}>{t(cell.output_hidden ? 'show_output' : 'hide_output')}</DropdownMenuItem> : null}
                    </>
                  ) : null}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => handleMore('delete')}><Trash2 />{t('delete_cell')}</DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      {aiOpen ? (
        <div className="nb-cell__ai">
          <div className="flex gap-2">
            <Input
              autoFocus
              placeholder={cell.type === 'sql' ? t('ai_placeholder_sql') : t('ai_placeholder_python')}
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setAiOpen(false);
                if (e.key === 'Enter') void askAi();
              }}
            />
            <Button disabled={aiBusy || !aiPrompt.trim()} onClick={() => void askAi()}>
              {aiBusy ? <Spinner /> : null}
              {t('ai_write')}
            </Button>
          </div>
        </div>
      ) : null}

      {code && cell.collapsed ? (
        <button type="button" className="nb-cell__folded" onClick={() => onChange({ collapsed: false })} aria-label={t('show_code')} title={t('show_code')}>
          {cell.source.trim().split('\n')[0] || t('show_code')} …
        </button>
      ) : code ? (
        <div className="nb-cell__editor">
          <Editor
            height={height}
            language={cell.type === 'sql' ? 'sql' : 'python'}
            theme={dark ? 'aicser-dark' : 'aicser-light'}
            defaultValue={cell.source}
            onChange={(v) => onChange({ source: v ?? '' })}
            beforeMount={(monaco) => {
              defineNotebookThemes(monaco as never);
              registerSqlCompletion(monaco as never);
              registerPythonCompletion(monaco as never);
              registerInlineAi(monaco as never);
            }}
            onMount={(editor, monaco) => {
              editorRef.current = editor as never;
              // Shift+Enter runs and moves on (like Jupyter); Ctrl/Cmd+Enter runs in place.
              // Actions, not commands: a command belongs to whichever editor was made last, so with several cells the
              // shortcut would run another one.
              const act = (id: string, key: number, run: () => void) => editor.addAction({ id: `aicser.${id}`, label: id, keybindings: [key], run });
              act('run-next', monaco.KeyMod.Shift | monaco.KeyCode.Enter, () => runRef.current(true));
              act('run', monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => runRef.current(false));
              act('run-insert', monaco.KeyMod.Alt | monaco.KeyCode.Enter, () => keysRef.current.insert?.());
              act('save', monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => keysRef.current.save?.());
              act('split', monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.Minus, () => keysRef.current.split?.());
              // Shift+Tab in the middle of code shows what the name or call is, as in Jupyter; elsewhere it still outdents.
              if (cell.type === 'python') editor.addAction({ id: 'aicser.docs', label: 'docs', keybindings: [monaco.KeyMod.Shift | monaco.KeyCode.Tab], run: () => {
                const at = editor.getPosition();
                const line = at ? editor.getModel()?.getLineContent(at.lineNumber).slice(0, at.column - 1) ?? '' : '';
                if (!line.trim() || !editor.getSelection()?.isEmpty()) editor.trigger('keyboard', 'outdent', null);
                else if (openCall(editor.getModel()?.getValueInRange({ startLineNumber: 1, startColumn: 1, endLineNumber: at!.lineNumber, endColumn: at!.column }) ?? '')) editor.trigger('keyboard', 'editor.action.triggerParameterHints', null);
                else editor.trigger('keyboard', 'editor.action.showHover', null);
              }, precondition: '!suggestWidgetVisible && !inSnippetMode' });
              // Esc leaves the editor for command mode, unless it's closing a suggestion or search.
              editor.addAction({ id: 'aicser.leave', label: 'leave', keybindings: [monaco.KeyCode.Escape], run: () => {
                (document.activeElement as HTMLElement | null)?.blur();
                keysRef.current.escape?.();
              }, precondition: '!suggestWidgetVisible && !findWidgetVisible && !parameterHintsVisible && !inlineSuggestionVisible' });
              const fit = () => setHeight(Math.min(Math.max(editor.getContentHeight(), LINE + 12), 30 * LINE + 12));
              editor.onDidContentSizeChange(fit);
              fit();
              props.registerEditor({
                focus: () => {
                  editor.focus();
                  editor.revealLineInCenterIfOutsideViewport(1);
                },
                insert: (text) => {
                  const selection = editor.getSelection();
                  if (!selection) return;
                  editor.executeEdits('notebook-insert', [{ range: selection, text, forceMoveMarkers: true }]);
                  editor.focus();
                },
                offset: () => {
                  const at = editor.getPosition();
                  return at ? editor.getModel()?.getOffsetAt(at) ?? null : null;
                },
              });
              if (cell.type === 'sql' && cell.data_source_id) {
                const uri = editor.getModel()?.uri.toString();
                if (uri) void schemaFor(cell.data_source_id).then((schema) => bindModelSchema(uri, schema));
              }
            }}
            options={{
              readOnly,
              minimap: { enabled: false },
              // Suggestions, hovers and parameter hints float above the page — the cell's
              // rounded editor box clips its overflow, which cut the suggestion list to a strip.
              fixedOverflowWidgets: true,
              scrollBeyondLastLine: false,
              automaticLayout: true,
              fontSize: 13,
              lineHeight: LINE,
              wordWrap: 'on',
              lineNumbers: 'on',
              lineNumbersMinChars: 3,
              folding: false,
              glyphMargin: false,
              renderLineHighlight: 'none',
              overviewRulerLanes: 0,
              hideCursorInOverviewRuler: true,
              scrollbar: { alwaysConsumeMouseWheel: false, vertical: 'auto' },
              padding: { top: 6, bottom: 6 },
              quickSuggestions: cell.type === 'sql' ? { other: true, strings: false, comments: false } : true,
              inlineSuggest: { enabled: true, mode: 'subwordSmart' },
              ariaLabel: t(`type_${cell.type}`),
            }}
          />
          {!cell.source.trim() && !readOnly ? (
            <div className="nb-cell__placeholder" aria-hidden>
              {cell.type === 'sql'
                ? (props.aiAvailable ? t('placeholder_sql_ai') : t('placeholder_sql'))
                : (props.aiAvailable ? t('placeholder_python_ai') : t('placeholder_python'))}
            </div>
          ) : null}
        </div>
      ) : null}

      {cell.type === 'markdown' ? (
        editingText && !readOnly ? (
          <div className="nb-cell__text-edit">
            <Textarea
              className="nb-cell__text-input"
              autoFocus
              rows={1}
              value={cell.source}
              placeholder={t('text_placeholder_notion')}
              onChange={(e) => onChange({ source: e.target.value })}
              onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
              onBlur={() => { if (cell.source.trim() && document.hasFocus()) setEditingText(false); }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setEditingText(false);
                  keysRef.current.escape?.();
                }
              }}
            />
            {activeSlashLine(cell.source) !== null && props.onSlashBlock ? (
              <BlockSlashMenu
                filter={activeSlashLine(cell.source) ?? ''}
                onPick={(type) => props.onSlashBlock?.(type)}
              />
            ) : null}
          </div>
        ) : (
          <div
            className="nb-cell__markdown nb-prose"
            role={readOnly ? undefined : 'button'}
            tabIndex={readOnly ? undefined : 0}
            onClick={(e) => {
              if (readOnly) return;
              const el = e.target as HTMLElement;
              if (el.closest('a, button')) return;
              setEditingText(true);
            }}
            onKeyDown={(e) => { if (!readOnly && e.key === 'Enter') setEditingText(true); }}
            aria-label={readOnly ? undefined : t('edit_text')}
          >
            {cell.source ? <MarkdownRenderer content={cell.source} className="nb-prose__md" /> : <span className="nb-text-empty text-muted-foreground">{t('text_empty_notion')}</span>}
          </div>
        )
      ) : null}

      {cell.type === 'chart' || cell.type === 'pivot' ? (
        <div className="nb-cell__chart">
          <div className="nb-chart-controls">
            <Combobox
              size="sm"
              className="min-w-[150px]"
              placeholder={t('chart_from')}
              emptyText={t('chart_needs_result')}
              value={spec.from}
              disabled={readOnly}
              options={props.results.map((r) => ({ value: r.name, label: r.name }))}
              onChange={(from) => props.onPickChartSource(from)}
              aria-label={t('chart_from')}
            />
            {cell.type === 'chart' ? (
              <Segmented
                size="sm"
                label={t('chart')}
                value={(spec.type || 'bar') as 'bar' | 'line' | 'area' | 'pie' | 'scatter'}
                options={(['bar', 'line', 'area', 'pie', 'scatter'] as const).map((k) => ({ value: k, label: t(`chart_${k}`), disabled: readOnly }))}
                onChange={(type) => onChange({ chart: { ...spec, type } })}
              />
            ) : null}
          </div>
          {cell.type === 'chart' ? (
            <div className="nb-chart-controls">
              <Field label={t('chart_x')}>
                <Combobox size="sm" className="min-w-[140px]" value={spec.x} disabled={readOnly || !columns.length}
                  options={colOptions} onChange={(x) => onChange({ chart: { ...spec, x } })} aria-label={t('chart_x')} />
              </Field>
              <Field label={t('chart_y')}>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="sm" variant="outline" disabled={readOnly || !columns.length} className="min-w-[170px] justify-start" aria-label={t('chart_y')}>
                      {(spec.y ?? []).join(', ') || t('chart_y')}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {colOptions.map((c) => (
                      <DropdownMenuItem
                        key={c.value}
                        onSelect={(e) => {
                          e.preventDefault();
                          const current = spec.y ?? [];
                          const y = current.includes(c.value) ? current.filter((x) => x !== c.value) : [...current, c.value];
                          onChange({ chart: { ...spec, y } });
                        }}
                      >
                        <Checkbox checked={(spec.y ?? []).includes(c.value)} />
                        {c.label}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              </Field>
              <Field label={t('summarize')}>
                <NativeSelect size="sm" className="w-[120px]" value={defaultAgg(spec)} disabled={readOnly} aria-label={t('summarize')}
                  onChange={(e) => onChange({ chart: { ...spec, agg: e.target.value as ChartSpec['agg'] } })}>
                  {AGGS.map((k) => <NativeSelectOption key={k} value={k}>{t(`agg_${k}`)}</NativeSelectOption>)}
                </NativeSelect>
              </Field>
              {spec.type !== 'pie' ? (
                <Field label={t('split_by')}>
                  <Combobox size="sm" className="min-w-[130px]" placeholder={t('none')} value={spec.series ?? undefined}
                    disabled={readOnly || !columns.length} options={[{ value: '', label: t('none') }, ...splitOptions]}
                    onChange={(series) => onChange({ chart: { ...spec, series: series || null } })} aria-label={t('split_by')} />
                </Field>
              ) : null}
              {spec.type === 'bar' || spec.type === 'area' || spec.type === 'line' || !spec.type ? (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={Boolean(spec.stacked)} disabled={readOnly} onCheckedChange={(checked) => onChange({ chart: { ...spec, stacked: checked === true } })} />
                  {t('stacked')}
                </label>
              ) : null}
              {spec.type === 'bar' || !spec.type ? (
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={Boolean(spec.horizontal)} disabled={readOnly} onCheckedChange={(checked) => onChange({ chart: { ...spec, horizontal: checked === true } })} />
                  {t('horizontal')}
                </label>
              ) : null}
            </div>
          ) : columns.length ? (
            <PivotFieldsPanel
              compact
              columns={columns}
              rows={pivotTableRows}
              layout={pivotLayout}
              disabled={readOnly}
              labels={pivotFieldLabels}
              onChange={(layout) => onChange({ chart: { ...spec, ...layoutToPivotSpec(layout) } })}
            />
          ) : null}
          <ChartBody {...props} spec={spec} />
        </div>
      ) : null}

      {cell.type === 'sql' || cell.type === 'python' ? (
        <>
        {props.controls?.length && !cell.output_hidden ? (
          <CellControls controls={props.controls} disabled={props.busy || !props.onControl} onChange={(id, value) => props.onControl?.(id, value)} />
        ) : null}
        {running && (props.liveText !== undefined || props.asking) ? (
          <>
            {props.liveText ? <div className="nb-output"><pre className="nb-output-text">{props.liveText}</pre></div> : null}
            {props.asking ? <CellInput key={props.asking.prompt} prompt={props.asking.prompt} onAnswer={props.asking.answer} /> : null}
          </>
        ) : cell.output_hidden && cell.output ? (
          <div className="nb-output"><Button size="sm" variant="ghost" className="w-fit" onClick={() => onChange({ output_hidden: false })}>{t('show_output')}</Button></div>
        ) : <CellOutputView
          output={cell.output}
          images={props.liveImages}
          dark={dark}
          canChart={cell.type === 'sql' && Boolean(cell.name)}
          readOnly={readOnly}
          onAction={props.onOutputAction}
          onFix={props.aiAvailable && !readOnly && cell.output?.kind === 'error' && cell.output.text
            ? () => props.onAskAi(
              `The cell fails with the error below. Fix the code so it runs and still does what it was written to do; change as little as possible.\n\nError:\n${cell.output!.text!.slice(-3000)}`,
            )
            : undefined}
        />}
        </>
      ) : null}
        </div>
      </div>
    </section>
    </AicserUi>
  );
}

/** The chart, or a plain next step when there's nothing to draw yet. */
function ChartBody(props: Props & { spec: ChartSpec }) {
  const t = useTranslations('notebooks');
  const { spec, chartData, chartProducer, dark } = props;
  // Stable so the chart doesn't redraw on every keystroke elsewhere.
  const noteFn = React.useCallback((shown: number, total: number) => t('chart_top_of', { shown, total }), [t]);
  const noteTopFn = React.useCallback((shown: number, total: number) => t('chart_top_only', { shown, total }), [t]);
  // Summaries are only as complete as the rows the notebook holds; say so when a query was capped.
  const partial = chartData?.row_count && chartData.row_count > chartData.rows.length
    ? <span className="nb-output-meta text-muted-foreground">{t('based_on_rows', { shown: chartData.rows.length, total: chartData.row_count })}</span>
    : null;
  if (chartData && props.cell.type === 'pivot' && (spec.rows?.length || spec.columns?.length)) {
    return <>{partial}<PivotView spec={spec} columns={chartData.columns} rows={chartData.rows} fileName={spec.from ?? 'pivot'} /></>;
  }
  if (chartData && props.cell.type === 'chart' && spec.x && (spec.y?.length || defaultAgg(spec) === 'count')) {
    return (
      <>
      {partial}
      <NotebookChart
        spec={spec}
        columns={chartData.columns}
        rows={chartData.rows}
        dark={dark}
        ariaLabel={t('chart_alt', { from: spec.from ?? '' })}
        otherLabel={t('chart_other')}
        note={noteFn}
        noteTop={noteTopFn}
      />
      </>
    );
  }
  let text: string;
  let action: React.ReactNode = null;
  if (!spec.from) {
    text = props.results.length ? t('chart_pick_result') : t('chart_needs_result');
  } else if (!chartData) {
    if (chartProducer) {
      text = t('chart_not_run', { name: spec.from });
      action = (
        <Button size="sm" variant="outline" disabled={props.busy} onClick={() => props.onRunCell(chartProducer.id)}>
          <Play />
          {t('run_name', { name: spec.from })}
        </Button>
      );
    } else {
      text = t('chart_missing', { name: spec.from });
    }
  } else {
    text = props.cell.type === 'pivot' ? t('pivot_hint') : t('chart_hint');
  }
  return (
    <div className="nb-chart-empty">
      <span className="text-muted-foreground">{text}</span>
      {action}
    </div>
  );
}

'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { notify as message } from '@/lib/ui/notify';
import {
  AlignHorizontalSpaceAround,
  AlignLeft,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Bell,
  Copy,
  FileText,
  Filter,
  GripVertical,
  Image as ImageIcon,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Plus,
  Settings,
  Sheet,
  Table2,
  Trash2,
} from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { useRouter, usePathname } from 'next/navigation';
import { Responsive } from 'react-grid-layout';
import { SettledWidthProvider } from './settledWidth';
import { useDragAutoScroll } from './useDragAutoScroll';
import { getChatHref } from '@/utils/appPaths';
import { cardTitleStyle, chartDescription, chartSource, sourcePatch } from '../utils/chartAnnotations';
import { InlineText } from '../components/InlineText';
import { emitWidgetOptionsPatch } from '../widgets/inlineEditEvents';
import { WidgetFootnote } from '../components/WidgetFootnote';
import { WidgetQuickBar } from '../components/WidgetQuickBar';
import { WatchNumberModal, type WatchTarget } from '@/components/alerts/WatchNumberModal';
import { DashboardWidgetCell } from '../components/DashboardWidgetCell';
import { LazyWidgetMount } from '../components/LazyWidgetMount';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { getCrossFilterValues } from '../utils/filterOperators';
import { isFilledStatWidget, shouldShowWidgetHeader } from '../utils/widgetCardHelpers';
import { DashboardIcon } from '../icons';
import '../icons/IconPicker.css';
import { isLayoutSlotWidget } from '../utils/layoutScaffolds';
import '../components/AddDashboardDrawer.css';
import { WidgetBlockPicker } from '../components/WidgetBlockPicker';
import { currentCanvasDrag, droppedCanvasItem, endCanvasDrag, type CanvasDragItem } from '../utils/canvasDrag';
import type { RuntimeFilter } from '../stores/useDashboardStore';
import { exportChartByWidget } from '../services/exportChartImageService';
import { copyChartData, exportCSV, exportExcel, normalizeToRows } from '../services/exportChartDataService';
import { useDashboardStore, useUndo, useRedo } from '../stores/useDashboardStore';
import { useTranslations } from 'next-intl';
import { widgetMinSize } from '../utils/widgetMinSize';
import { displayTitle } from '../utils/widgetAutoTitle';
import { columnHeaderFromKey } from '@/utils/columnLabels';
import { formatNumber } from '../utils/numberFormatter';
import { resolveLayoutCollisions, hasLayoutOverlaps } from '../utils/layoutSanitize';
import { isSafeChartTypeSwitchTarget } from '@/components/charts/chartTypeCatalog';
import { dialog } from '@/lib/ui/dialog';
import { UiText, useUiText } from '@/lib/i18n/uiText';

// Re-lays out once the width settles, not on every frame of a panel opening.
const ResponsiveGridLayout = SettledWidthProvider(Responsive);

type CanvasMenuItem = {
  key?: string;
  label?: React.ReactNode;
  icon?: React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  type?: 'divider' | 'group';
  children?: CanvasMenuItem[];
};

function CanvasMenuItems({ items, onPick }: { items: CanvasMenuItem[]; onPick: (key: string) => void }) {
  return (
    <>
      {items.filter(Boolean).map((item, index) => {
        if (item.type === 'divider') return <DropdownMenuSeparator key={`sep-${index}`} />;
        if (item.type === 'group') {
          return (
            <DropdownMenuGroup key={item.key || `grp-${index}`}>
              {item.label ? <DropdownMenuLabel>{item.label}</DropdownMenuLabel> : null}
              {item.children ? <CanvasMenuItems items={item.children} onPick={onPick} /> : null}
            </DropdownMenuGroup>
          );
        }
        if (item.children?.length) {
          return (
            <DropdownMenuSub key={item.key || `sub-${index}`}>
              <DropdownMenuSubTrigger>
                {item.icon}
                {item.label}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <CanvasMenuItems items={item.children} onPick={onPick} />
              </DropdownMenuSubContent>
            </DropdownMenuSub>
          );
        }
        return (
          <DropdownMenuItem
            key={item.key || `item-${index}`}
            disabled={item.disabled}
            variant={item.danger ? 'destructive' : 'default'}
            onSelect={() => {
              if (item.key && !item.disabled) onPick(item.key);
            }}
          >
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        );
      })}
    </>
  );
}

function WidgetOverflowMenu({ items, onPick }: { items: CanvasMenuItem[]; onPick: (key: string) => void }) {
  const uiText = useUiText();
  return (
    <AicserUi>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="no-drag" aria-label={uiText("More")} onClick={(e) => e.stopPropagation()}>
            <MoreHorizontal />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="widget-overflow-dropdown">
          <CanvasMenuItems items={items} onPick={onPick} />
        </DropdownMenuContent>
      </DropdownMenu>
    </AicserUi>
  );
}

function WidgetRowsTable({
  rows,
  columns,
  scrollY,
}: {
  rows: Record<string, unknown>[];
  columns: { key: string; title: string; render: (val: unknown) => React.ReactNode }[];
  scrollY: number;
}) {
  const uiText = useUiText();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, pages);
  const start = (safePage - 1) * pageSize;
  const slice = rows.slice(start, start + pageSize);
  return (
    <div>
      <div className="query-results-table overflow-auto rounded-md border" style={{ maxHeight: scrollY }}>
        <Table>
          <TableHeader>
            <TableRow>
              {columns.map((column) => (
                <TableHead key={column.key}>{column.title}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {slice.map((row, index) => (
              <TableRow key={start + index}>
                {columns.map((column) => (
                  <TableCell key={column.key} className="max-w-[16rem] truncate">
                    {column.render(row[column.key])}
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="mt-2 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>{total === 0 ? '0–0 of 0' : `${start + 1}–${Math.min(start + pageSize, total)} of ${total}`}</span>
        <div className="flex items-center gap-2">
          <NativeSelect
            size="sm"
            value={String(pageSize)}
            aria-label={uiText("Rows per page")}
            onChange={(e) => {
              setPageSize(Number(e.target.value));
              setPage(1);
            }}
          >
            {['10', '25', '50', '100'].map((size) => (
              <NativeSelectOption key={size} value={size}>{size}</NativeSelectOption>
            ))}
          </NativeSelect>
          <Button size="sm" variant="outline" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}><UiText s="Prev" /></Button>
          <Button size="sm" variant="outline" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)}><UiText s="Next" /></Button>
        </div>
      </div>
    </div>
  );
}

// Layout x/y/w/h values are authored against the base (lg, 12-column) grid — the
// `cols` prop below only changes how that same grid renders at narrower breakpoints —
// so keyboard nudge/resize bounds are checked against this fixed reference, and widget
// templates don't define per-type minimums (see widgetTemplates.tsx), hence a shared floor.
const GRID_COLS = 12;
const GRID_MIN_W = 2;
const GRID_MIN_H = 2;

export default function DashboardCanvas({
  widgets,
  layout,
  selectedWidgetId,
  setSelectedWidgetId,
  setLayout,
  removeWidget,
  duplicateWidget,
  onAddWidget,
  onDropItem,
  onApplyStoryStarter,
  onOpenAddPanel,
  setPropertiesCollapsed,
  onUpdateWidget,
  onLayoutSync,
  dashboardId,
  runtimeFilters = [],
  onCrossFilter,
  onClearDateFilters,
  onWidgetChartClick,
  onPageLayoutChange,
  readOnly = false,
  pages = [],
  onMoveWidgetToPage,
  peerEditingWidgetId = null,
  onCollabCursorMove,
}: {
  widgets: any[];
  layout: any[];
  selectedWidgetId: string | null;
  setSelectedWidgetId: (id: string | null) => void;
  setLayout: (l: any[]) => void;
  removeWidget: (id: string) => void;
  duplicateWidget?: (id: string) => void;
  onAddWidget: (template?: any) => void;
  /** A block or saved chart dragged from the Add panel, dropped at a grid position. */
  onDropItem?: (item: CanvasDragItem, position: { x: number; y: number }) => void;
  onApplyStoryStarter?: (id: import('../utils/storyStarters').StoryStarterId) => void;
  /** Dashboards: blocks are added from the Add panel, so the empty board offers it instead of its own list. */
  onOpenAddPanel?: () => void;
  setPropertiesCollapsed: (collapsed: boolean) => void;
  onUpdateWidget?: (id: string, updates: any) => void;
  onLayoutSync?: (l: any[]) => void;
  dashboardId?: string;
  runtimeFilters?: RuntimeFilter[];
  onCrossFilter?: (field: string, value: unknown) => void;
  onClearDateFilters?: () => void;
  onWidgetChartClick?: (
    widget: (typeof widgets)[number],
    field: string,
    value: unknown,
    shiftKey: boolean
  ) => void;
  onPageLayoutChange?: (l: any[]) => void;
  readOnly?: boolean;
  pages?: { id: string; name: string }[];
  onMoveWidgetToPage?: (widgetId: string, pageId: string) => void | Promise<void>;
  peerEditingWidgetId?: string | null;
  onCollabCursorMove?: (x: number, y: number, widgetId?: string | null) => void;
}) {
  const td = useTranslations('dashboards');
  const tPage = useTranslations('dashboards_page');
  const router = useRouter();
  const pathname = usePathname();
  const isDesigner = pathname?.includes('chart-designer');
  const isEditing = !readOnly && !isDesigner;

  const widgetById = useMemo(() => {
    return new Map(widgets.map((widget) => [widget.id, widget]));
  }, [widgets]);

  const cleanLayout = useCallback((nextLayout: any[]) => {
    return nextLayout.map(({ static: _static, moved: _moved, ...item }) => ({ ...item }));
  }, []);

  /** Only mirror RGL into React state while the user is actively dragging/resizing.
   *  Mount/breakpoint/WidthProvider noise must not rewrite saved layout. */
  const layoutGestureRef = React.useRef(false);
  /** Snapshot so Escape / cancelled gestures restore neighbors untouched. */
  const layoutBeforeGestureRef = React.useRef<any[] | null>(null);
  const gestureCancelledRef = React.useRef(false);

  const commitLayout = useCallback(
    (
      nextLayout: any[],
      options?: {
        sync?: boolean;
        movedId?: string | null;
        before?: { x: number; y: number; w: number; h: number } | null;
        /** Skip collision resolve (Escape restore of a known-clean snapshot). */
        skipResolve?: boolean;
      },
    ) => {
      const cleanedLayout = cleanLayout(nextLayout);
      const resolvedLayout = options?.skipResolve
        ? cleanedLayout
        : resolveLayoutCollisions(cleanedLayout, {
            movedId: options?.movedId ?? null,
            cols: GRID_COLS,
            before: options?.before ?? null,
          });

      if (onPageLayoutChange) {
        onPageLayoutChange(resolvedLayout);
      } else {
        setLayout(resolvedLayout);
      }

      if (options?.sync) {
        onLayoutSync?.(resolvedLayout);
      }

      return resolvedLayout;
    },
    [cleanLayout, onLayoutSync, onPageLayoutChange, setLayout]
  );

  /** Stable RGL layouts map — always 12 cols so properties overlay never changes grid units. */
  const rglLayouts = useMemo(() => {
    const withStatic = layout.map((item) => ({
      ...item,
      static: !isEditing || !!widgetById.get(item.i)?.isLocked,
      // Below its type's size a chart's axes, a table's rows or a map no longer fit the card.
      minW: Math.max(GRID_MIN_W, Number(item.minW) || GRID_MIN_W, widgetMinSize(widgetById.get(item.i)?.chartType).w),
      minH: Math.max(GRID_MIN_H, Number(item.minH) || GRID_MIN_H, widgetMinSize(widgetById.get(item.i)?.chartType).h),
    }));
    return {
      lg: withStatic,
      md: withStatic,
      sm: withStatic,
      xs: withStatic,
      xxs: withStatic,
    };
  }, [layout, isEditing, widgetById]);

  /** One-shot heal for layouts saved while allowOverlap left stacked widgets. */
  useEffect(() => {
    if (!isEditing || layoutGestureRef.current) return;
    if (!layout.length || !hasLayoutOverlaps(layout)) return;
    commitLayout(layout, { sync: true });
  }, [isEditing, layout, commitLayout]);

  const handleLayoutChange = useCallback(
    (current: any[]) => {
      if (!isEditing || !layoutGestureRef.current || gestureCancelledRef.current) return;
      // During drag/resize keep neighbors put (allowOverlap). Resolve once on stop.
      commitLayout(current, { sync: false, skipResolve: true });
    },
    [commitLayout, isEditing]
  );

  const gridWrapRef = React.useRef<HTMLDivElement | null>(null);
  const autoScroll = useDragAutoScroll(gridWrapRef);

  const beginLayoutGesture = useCallback(() => {
    autoScroll.start();
    layoutGestureRef.current = true;
    gestureCancelledRef.current = false;
    layoutBeforeGestureRef.current = layout.map((item) => ({ ...item }));
  }, [layout, autoScroll]);

  /** Suppress the synthetic click that browsers fire after HTML5 drop / RGL drag,
   *  so the properties panel opens only on intentional click/select. */
  const suppressPropertiesOpenUntilRef = React.useRef(0);

  const suppressPropertiesOpenBriefly = useCallback(() => {
    suppressPropertiesOpenUntilRef.current = Date.now() + 450;
  }, []);

  const openPropertiesIfAllowed = useCallback(() => {
    if (Date.now() < suppressPropertiesOpenUntilRef.current) return;
    setPropertiesCollapsed(false);
  }, [setPropertiesCollapsed]);

  const cancelLayoutGesture = useCallback(() => {
    autoScroll.stop();
    if (!layoutBeforeGestureRef.current) return;
    gestureCancelledRef.current = true;
    layoutGestureRef.current = false;
    suppressPropertiesOpenBriefly();
    commitLayout(layoutBeforeGestureRef.current.map((item) => ({ ...item })), {
      sync: false,
      skipResolve: true,
    });
  }, [commitLayout, suppressPropertiesOpenBriefly, autoScroll]);

  const endLayoutGesture = useCallback(
    (nextLayout: any[], movedId?: string | null, beforeItem?: { x: number; y: number; w: number; h: number } | null) => {
      autoScroll.stop();
      layoutGestureRef.current = false;
      // Only a real move/resize should swallow the click that follows. react-grid-layout also
      // reports a "drag" for a plain click on the header, which stopped the title from opening
      // Properties.
      const beforeRef =
        beforeItem ||
        (movedId && layoutBeforeGestureRef.current
          ? layoutBeforeGestureRef.current.find((item) => String(item.i) === String(movedId))
          : null);
      const afterRef = movedId ? nextLayout.find((item) => String(item.i) === String(movedId)) : null;
      const moved =
        !beforeRef ||
        !afterRef ||
        ['x', 'y', 'w', 'h'].some((k) => Number((beforeRef as any)[k]) !== Number((afterRef as any)[k]));
      if (moved) suppressPropertiesOpenBriefly();

      // Escape (or other cancel) already restored the snapshot — ignore the stop event.
      if (gestureCancelledRef.current) {
        gestureCancelledRef.current = false;
        const snapshot = layoutBeforeGestureRef.current;
        layoutBeforeGestureRef.current = null;
        if (snapshot) {
          commitLayout(snapshot.map((item) => ({ ...item })), {
            sync: false,
            skipResolve: true,
          });
        }
        return;
      }

      const beforeFromSnapshot =
        beforeItem ||
        (movedId && layoutBeforeGestureRef.current
          ? layoutBeforeGestureRef.current.find((item) => String(item.i) === String(movedId))
          : null);

      layoutBeforeGestureRef.current = null;
      commitLayout(nextLayout, {
        sync: true,
        movedId: movedId ?? null,
        before: beforeFromSnapshot
          ? {
              x: Number(beforeFromSnapshot.x),
              y: Number(beforeFromSnapshot.y),
              w: Number(beforeFromSnapshot.w),
              h: Number(beforeFromSnapshot.h),
            }
          : null,
      });
    },
    [commitLayout, suppressPropertiesOpenBriefly, autoScroll]
  );

  const canvasZoom = useDashboardStore((s) => s.canvasZoom);
  const setCanvasZoom = useDashboardStore((s) => s.setCanvasZoom);
  const ZOOM_STEPS_CANVAS = [25, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200];

  // Multi-widget selection
  const selectedWidgetIds = useDashboardStore((s) => s.selectedWidgetIds);
  const toggleWidgetInSelection = useDashboardStore((s) => s.toggleWidgetInSelection);
  const clearMultiSelection = useDashboardStore((s) => s.clearMultiSelection);
  const selectWidgets = useDashboardStore((s) => s.selectWidgets);
  // A box dragged on the empty canvas picks every widget it touches (start and current corner, page pixels).
  const [selectBox, setSelectBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const boxEndedRef = React.useRef(false);
  const finishSelectBox = useCallback(() => {
    if (!selectBox) return;
    const rect = {
      left: Math.min(selectBox.x0, selectBox.x1),
      top: Math.min(selectBox.y0, selectBox.y1),
      right: Math.max(selectBox.x0, selectBox.x1),
      bottom: Math.max(selectBox.y0, selectBox.y1),
    };
    setSelectBox(null);
    // A click is not a box.
    if (rect.right - rect.left <= 4 && rect.bottom - rect.top <= 4) return;
    boxEndedRef.current = true;
    const picked = Array.from(gridWrapRef.current?.querySelectorAll<HTMLElement>('.widget-card[data-widget-id]') ?? [])
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return rect.left < r.right && r.left < rect.right && rect.top < r.bottom && r.top < rect.bottom;
      })
      .map((el) => el.getAttribute('data-widget-id') || '')
      .filter(Boolean);
    selectWidgets(picked);
  }, [selectBox, selectWidgets]);
  const bulkDeleteWidgets = useDashboardStore((s) => s.bulkDeleteWidgets);

  /** Align every selected widget's left (x) or top (y) edge to the leftmost/topmost of the group. */
  const alignSelectedWidgets = useCallback(
    (edge: 'left' | 'top') => {
      const ids = Array.from(selectedWidgetIds);
      if (ids.length < 2) return;
      const selected = layout.filter((item) => ids.includes(item.i));
      if (selected.length < 2) return;
      const target = edge === 'left' ? Math.min(...selected.map((item) => item.x)) : Math.min(...selected.map((item) => item.y));
      const nextLayout = layout.map((item) =>
        ids.includes(item.i) ? { ...item, [edge === 'left' ? 'x' : 'y']: target } : item,
      );
      commitLayout(nextLayout, { sync: true, skipResolve: true });
    },
    [selectedWidgetIds, layout, commitLayout],
  );

  /** Spread selected widgets with equal gaps between them along one axis, keeping the outermost two in place. */
  const distributeSelectedWidgets = useCallback(
    (axis: 'horizontal' | 'vertical') => {
      const ids = Array.from(selectedWidgetIds);
      if (ids.length < 3) return;
      const selected = layout.filter((item) => ids.includes(item.i));
      if (selected.length < 3) return;

      const posKey = axis === 'horizontal' ? 'x' : 'y';
      const sizeKey = axis === 'horizontal' ? 'w' : 'h';
      const sorted = [...selected].sort((a, b) => a[posKey] - b[posKey]);
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const totalSize = sorted.reduce((sum, item) => sum + item[sizeKey], 0);
      const gap = (last[posKey] + last[sizeKey] - first[posKey] - totalSize) / (sorted.length - 1);

      const nextPositions = new Map<string, number>();
      let cursor = first[posKey];
      sorted.forEach((item) => {
        nextPositions.set(item.i, Math.round(cursor));
        cursor += item[sizeKey] + gap;
      });

      const nextLayout = layout.map((item) =>
        nextPositions.has(item.i) ? { ...item, [posKey]: nextPositions.get(item.i)! } : item,
      );
      commitLayout(nextLayout, { sync: true, skipResolve: true });
    },
    [selectedWidgetIds, layout, commitLayout],
  );

  // Undo / redo
  const undo = useUndo();
  const redo = useRedo();

  const [isDragOver, setIsDragOver] = useState(false);
  const [editingWidgetId, setEditingWidgetId] = useState<string | null>(null);
  const [tempTitle, setTempTitle] = useState('');
  const [designerRowHeight, setDesignerRowHeight] = useState(40);
  const [focusedWidgetId, setFocusedWidgetId] = useState<string | null>(null);
  const [tableWidgetId, setTableWidgetId] = useState<string | null>(null);

  const handleFocusWidget = useCallback((widgetId: string) => {
    setFocusedWidgetId(widgetId);
  }, []);

  const handleExitFocus = useCallback(() => {
    setFocusedWidgetId(null);
  }, []);

  useEffect(() => {
    if (!focusedWidgetId) return;
    const frame = requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => cancelAnimationFrame(frame);
  }, [focusedWidgetId]);

  useEffect(() => {
    if (!isDesigner) return;
    const rows = 24; // Matched with DESIGNER_DEFAULT_CHART_HEIGHT
    // The chart fills the canvas area exactly: measured, not guessed from the window (the header,
    // toolbar and padding above it vary), so its bottom edge and source line are never cut off.
    const area = document.querySelector('.designer-canvas-container') as HTMLElement | null;
    const updateHeight = () => {
      const available = area?.clientHeight || window.innerHeight - 160;
      setDesignerRowHeight(Math.max(20, Math.floor(available / rows)));
    };
    updateHeight();
    if (area && typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(updateHeight);
      observer.observe(area);
      return () => observer.disconnect();
    }
    window.addEventListener('resize', updateHeight);
    return () => window.removeEventListener('resize', updateHeight);
  }, [isDesigner]);

  // ─── Global canvas keyboard shortcuts ─────────────────────────────────────
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Don't capture when typing inside an input, textarea or contenteditable
      const target = e.target as HTMLElement;
      if (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable ||
        target.closest('.ant-select') ||
        target.closest('.ant-input') ||
        target.closest('.tiptap') ||
        target.closest('[data-gramm]')
      ) {
        return;
      }

      // Zoom shortcuts work in both View and Edit modes
      if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
        e.preventDefault();
        const next = ZOOM_STEPS_CANVAS.find((z) => z > canvasZoom);
        if (next) setCanvasZoom(next);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '-') {
        e.preventDefault();
        const next = [...ZOOM_STEPS_CANVAS].reverse().find((z) => z < canvasZoom);
        if (next) setCanvasZoom(next);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === '0') {
        e.preventDefault();
        setCanvasZoom(100);
        return;
      }

      if (readOnly) return;

      // Escape during drag/resize — cancel and restore pre-gesture layout
      if (e.key === 'Escape' && layoutGestureRef.current) {
        e.preventDefault();
        cancelLayoutGesture();
        return;
      }

      // Escape closes an open menu, popover or dialog; it must not also deselect the chart.
      if (
        e.key === 'Escape' &&
        document.querySelector(
          '.ant-dropdown:not(.ant-dropdown-hidden), .ant-popover:not(.ant-popover-hidden), .ant-modal-wrap, .chart-inline-editor, .ant-select-dropdown:not(.ant-select-dropdown-hidden), .ant-picker-dropdown:not(.ant-picker-dropdown-hidden)',
        )
      ) {
        return;
      }

      // The Designer shows one chart: nothing to deselect, and deleting goes through its
      // confirmed "Delete chart" button, never a stray Backspace.
      if (isDesigner && (e.key === 'Escape' || e.key === 'Delete' || e.key === 'Backspace')) {
        return;
      }

      // Escape — exit focus mode or deselect widget
      if (e.key === 'Escape') {
        if (focusedWidgetId) {
          setFocusedWidgetId(null);
          return;
        }
        setSelectedWidgetId(null);
        return;
      }

      // Delete / Backspace — remove selected widget
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedWidgetId) {
        e.preventDefault();
        const widget = widgets.find((w) => w.id === selectedWidgetId);
        const widgetTitle = widget?.title || 'this widget';
        dialog.confirm({
          title: td('delete_widget_confirm_title') || 'Delete widget?',
          content: td('delete_widget_confirm_body') || `Remove "${widgetTitle}"? This cannot be undone.`,
          okButtonProps: { danger: true },
          okText: td('delete_widget') || 'Delete',
          onOk: () => removeWidget(selectedWidgetId),
        });
        return;
      }

      // Ctrl/Cmd+Z — undo
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey) {
        e.preventDefault();
        undo?.();
        return;
      }

      // Ctrl/Cmd+Y or Ctrl+Shift+Z — redo
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey))) {
        e.preventDefault();
        redo?.();
        return;
      }

      // Ctrl/Cmd+D — duplicate widget
      if ((e.ctrlKey || e.metaKey) && e.key === 'd' && selectedWidgetId) {
        e.preventDefault();
        duplicateWidget?.(selectedWidgetId);
        return;
      }

      // Ctrl/Cmd+Enter — expand/focus widget
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && selectedWidgetId) {
        e.preventDefault();
        setFocusedWidgetId(selectedWidgetId);
        return;
      }

      // Arrow keys — nudge selected widget by one grid unit; Shift+Arrow — resize
      // it by one grid unit (grow/shrink w/h depending on direction). Mirrors what
      // a mouse drag/resize does by going through the same commitLayout path react-grid-layout's
      // onDragStop/onResizeStop use, so persistence/sync behaves identically.
      if (selectedWidgetId && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        const widget = widgetById.get(selectedWidgetId);
        if (widget?.isLocked) return; // mouse drag/resize is disabled for locked widgets too
        e.preventDefault();
        const itemIdx = layout.findIndex((l) => l.i === selectedWidgetId);
        if (itemIdx < 0) return;
        const item = layout[itemIdx];
        if (!item) return;
        let { x, y, w, h } = item;

        if (e.shiftKey) {
          // Resize
          const before = { x, y, w, h };
          if (e.key === 'ArrowLeft') w = Math.max(GRID_MIN_W, w - 1);
          if (e.key === 'ArrowRight') w = Math.min(GRID_COLS - x, w + 1);
          if (e.key === 'ArrowUp') h = Math.max(GRID_MIN_H, h - 1);
          if (e.key === 'ArrowDown') h = h + 1;
          const next = [...layout];
          next[itemIdx] = { ...item, x, y, w, h };
          commitLayout(next, {
            sync: true,
            movedId: selectedWidgetId,
            before,
          });
        } else {
          // Move
          if (e.key === 'ArrowLeft') x = Math.max(0, x - 1);
          if (e.key === 'ArrowRight') x = Math.min(GRID_COLS - w, x + 1);
          if (e.key === 'ArrowUp') y = Math.max(0, y - 1);
          if (e.key === 'ArrowDown') y = y + 1;
          const next = [...layout];
          next[itemIdx] = { ...item, x, y, w, h };
          commitLayout(next, {
            sync: true,
            movedId: selectedWidgetId,
          });
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [readOnly, selectedWidgetId, focusedWidgetId, widgets, widgetById, removeWidget, duplicateWidget, setSelectedWidgetId, td, undo, redo, canvasZoom, setCanvasZoom, layout, commitLayout, cancelLayoutGesture]);

  const dashboards = useDashboardStore((s) => s.dashboards);
  // "Watch this number": an alert on the widget's chart (EE alerts).
  const [watchTarget, setWatchTarget] = useState<WatchTarget | null>(null);
  const isLoadingDashboards = useDashboardStore((s) => s.isLoadingDashboards);
  const hasLoadedDashboards = useDashboardStore((s) => s.hasLoadedDashboards);
  const fetchDashboards = useDashboardStore((s) => s.fetchDashboards);
  const activeDashboardId = useDashboardStore((s) => s.activeDashboardId);
  const setActiveDashboardId = useDashboardStore((s) => s.setActiveDashboardId);
  const linkWidgetToDashboard = useDashboardStore((s) => s.linkWidgetToDashboard);

  useEffect(() => {
    if (!hasLoadedDashboards && !isLoadingDashboards) {
      void fetchDashboards();
    }
  }, [fetchDashboards, hasLoadedDashboards, isLoadingDashboards]);

  const handleCopyToDashboard = async (targetDashboardId: string, widget: any, move = false) => {
    const target = dashboards.find((d) => d.id === targetDashboardId)?.name || td('untitled_dashboard');
    try {
      const layoutItem = layout.find((l) => l.i === widget.id);
      // Prefer link (shared library definition) when the widget already has a chartId.
      // Fall back to copy for unsaved / ephemeral widgets.
      if (widget?.chartId) {
        await linkWidgetToDashboard(widget, layoutItem, targetDashboardId, 'link');
      } else {
        await useDashboardStore.getState().copyWidgetToDashboard(widget, layoutItem, targetDashboardId);
      }
      if (move) {
        removeWidget(widget.id);
        message.success(td('toast_widget_moved', { name: target }));
      } else {
        message.success(td('toast_widget_copied', { name: target }));
      }

      if (isDesigner) {
        router.push(`/dashboards?id=${targetDashboardId}&mode=edit`);
      }
    } catch (error) {
      console.error('Failed to add widget to dashboard:', error);
      message.error(td('toast_widget_copy_failed'));
    }
  };

  const handleMenuClick = (key: string, widgetId: string) => {
    const widget = widgets.find((w) => w.id === widgetId);

    if (!widget) {
      console.error('Widget not found for CSV export');
      return;
    }

    switch (key) {
      case 'duplicate':
        duplicateWidget?.(widgetId);
        break;

      case 'export-csv':
        try {
          exportCSV(widget.chartData, widget.title || 'chart-data', widget);
        } catch {
          message.error(td('export_failed'));
        }
        break;

      case 'copy-data':
        copyChartData(widget.chartData, widget)
          .then((n) => (n ? message.success(td('data_copied', { count: n })) : message.info(td('view_table_empty'))))
          .catch(() => message.error(td('copy_failed')));
        break;

      case 'export-excel':
        try {
          exportExcel(widget.chartData, widget.title || 'chart-data', widget);
        } catch {
          message.error(td('export_failed'));
        }
        break;

      case 'export-png':
        exportChartByWidget(widgetId, widget ? displayTitle(widget, tPage as never) : undefined, 'png', {
          description: chartDescription(widget?.chartOptions),
          source: chartSource(widget?.chartOptions),
        });
        break;

      case 'export-png-print':
        exportChartByWidget(widgetId, widget ? displayTitle(widget, tPage as never) : undefined, 'png-print', {
          description: chartDescription(widget?.chartOptions),
          source: chartSource(widget?.chartOptions),
        });
        break;

      case 'export-svg':
        exportChartByWidget(widgetId, widget ? displayTitle(widget, tPage as never) : undefined, 'svg', {
          description: chartDescription(widget?.chartOptions),
          source: chartSource(widget?.chartOptions),
        });
        break;

      case 'focus':
        handleFocusWidget(widgetId);
        break;

      case 'view-table': {
        const rows = normalizeToRows(widget.chartData, widget);
        if (!rows.length) {
          message.info(td('view_table_empty'));
          break;
        }
        setTableWidgetId(widgetId);
        break;
      }

      case 'explain': {
        const w = widgets.find((x) => x.id === widgetId);
        const dashId = dashboardId || activeDashboardId;
        router.push(
          getChatHref({
            mode: 'dashboard',
            prompt: td('ask_ai_about_chart_prompt', { title: w?.title || td('this_chart') }),
            data_source_id: w?.dataSourceId ? String(w.dataSourceId) : undefined,
            dashboard_id: dashId ? String(dashId) : undefined,
            target_widget_id: widgetId,
          }),
        );
        break;
      }

      case 'delete':
        dialog.confirm({
          title: td('delete_widget_confirm_title') || 'Delete widget?',
          content: td('delete_widget_confirm_body') || 'This action cannot be undone.',
          okText: td('delete_widget') || 'Delete',
          okButtonProps: { danger: true },
          onOk: () => removeWidget(widgetId),
        });
        break;

      case 'configure':
        setPropertiesCollapsed(false);
        break;

      case 'lock':
        onUpdateWidget?.(widgetId, { isLocked: !widget.isLocked });
        break;

      case 'watch': {
        const data = widget.chartData as { value?: unknown; y?: unknown[] } | undefined;
        const raw = data?.value ?? (Array.isArray(data?.y) ? data!.y!.reduce<number>((a, v) => a + (Number(v) || 0), 0) : undefined);
        const current = raw == null ? null : Number(raw);
        setWatchTarget({
          kind: 'chart',
          chartId: String(widget.chartId),
          title: widget.title,
          currentValue: Number.isFinite(current as number) ? (current as number) : null,
        });
        break;
      }

      default:
        if (key.startsWith('move-to-page-')) {
          const targetPageId = key.replace('move-to-page-', '');
          void onMoveWidgetToPage?.(widgetId, targetPageId);
          break;
        }
        if (key.startsWith('move-to-dash-')) {
          void handleCopyToDashboard(key.replace('move-to-dash-', ''), widget, true);
          break;
        }
        if (key.startsWith('copy-to-')) {
          const targetDashboardId = key.replace('copy-to-', '');
          handleCopyToDashboard(targetDashboardId, widget);
        }
        break;
    }
  };

  const getMenuItems = (widgetId?: string) => {
    const w = widgetId ? widgets.find((x) => x.id === widgetId) : null;
    const isNonChart = w && (w.chartType === 'text' || w.chartType === 'slicer' || w.chartType === 'filter' || w.chartType === 'divider' || w.chartType === 'image');
    const items: any[] = [
    {
      key: 'configure',
      label: td('widget_settings'),
      icon: <Settings />,
    },
    {
      key: 'focus',
      label: td('focus_widget'),
      icon: <Maximize2 />,
    },
    ...(!isNonChart
      ? [
          {
            key: 'view-table',
            label: td('view_table'),
            icon: <Table2 />,
          },
        ]
      : []),
    {
      key: 'duplicate',
      label: td('duplicate_widget'),
      icon: <Copy />,
    },
    ];

    if (pages.length > 1 && onMoveWidgetToPage) {
      items.push({
        key: 'move-to-page',
        label: td('move_to_page'),
        children: pages.map((p) => ({
          key: `move-to-page-${p.id}`,
          label: p.name,
        })),
      });
    }

    if (!isNonChart && isEnterpriseEdition()) {
      items.push({
        key: 'explain',
        label: td('ask_ai_about_chart'),
        icon: <AicserAvatar size={14} />,
      });
    }
    if (!isNonChart && isEnterpriseEdition() && w?.chartId) {
      items.push({ key: 'watch', label: td('menu_watch_number'), icon: <Bell /> });
    }

    items.push(
    (() => {
      // On a dashboard, only *other* dashboards make sense, and moving is as common as copying.
      // In the Chart Designer there is no current dashboard: it's "add to dashboard".
      const currentId = isDesigner ? undefined : dashboardId || activeDashboardId;
      const others = dashboards.filter((d) => d.id !== currentId);
      const entry = (prefix: string) => (d: (typeof dashboards)[number]) => ({
        key: `${prefix}${d.id}`,
        label: d.name || td('untitled_dashboard'),
      });
      const empty = [{ key: 'no-dashboards', label: td('menu_no_other_dashboards'), disabled: true }];
      if (isDesigner) {
        return {
          key: 'copy-to-dashboard',
          label: td('menu_copy_to_dashboard'),
          icon: <Copy />,
          children: others.length ? others.map(entry('copy-to-')) : empty,
        };
      }
      return {
        key: 'copy-to-dashboard',
        label: td('menu_copy_or_move_dashboard'),
        icon: <Copy />,
        children: others.length
          ? [
              { type: 'group' as const, key: 'grp-copy', label: td('menu_group_copy'), children: others.map(entry('copy-to-')) },
              { type: 'group' as const, key: 'grp-move', label: td('menu_group_move'), children: others.map(entry('move-to-dash-')) },
            ]
          : empty,
      };
    })(),
    ...(!isNonChart ? [
      {
        key: 'export-data',
        label: td('menu_data'),
        icon: <Sheet />,
        children: [
          { key: 'copy-data', label: td('menu_copy_data'), icon: <Copy /> },
          { key: 'export-csv', label: td('menu_download_csv'), icon: <FileText /> },
          { key: 'export-excel', label: td('menu_download_excel'), icon: <Sheet /> },
        ],
      },
      {
        key: 'export-image',
        label: td('menu_image'),
        icon: <ImageIcon />,
        children: [
          { key: 'export-png', label: td('menu_download_png') },
          { key: 'export-png-print', label: td('menu_download_png_print') },
          { key: 'export-svg', label: td('menu_download_svg') },
        ],
      },
    ] : []),
    { type: 'divider' as const },
    {
      key: 'lock',
      label: w?.isLocked ? td('menu_unlock') : td('menu_lock'),
      icon: w?.isLocked ? <LockOpen /> : <Lock />,
    },
    { type: 'divider' as const },
    {
      key: 'delete',
      label: td('delete_widget'),
      icon: <Trash2 />,
      danger: true,
    },
    );

    return items;
  };

  const startEditing = (widget: any) => {
    setEditingWidgetId(widget.id);
    setTempTitle(widget.title);
  };

  const saveTitle = () => {
    if (editingWidgetId && onUpdateWidget) {
      onUpdateWidget(editingWidgetId, { title: tempTitle });
    }
    setEditingWidgetId(null);
  };

  const zoomScale = canvasZoom / 100;
  const zoomStyle: React.CSSProperties = canvasZoom !== 100
    ? {
        transform: `scale(${zoomScale})`,
        transformOrigin: 'top left',
        ...(zoomScale < 1 ? { width: `${100 / zoomScale}%` } : {}),
      }
    : {};

  return (
    <div
      className={`dashboard-container ${isDragOver && isEditing ? 'drag-over' : ''} ${readOnly ? 'read-only is-viewing' : 'is-editing'}`}
      data-canvas-zoom={canvasZoom}
      style={zoomStyle}
      onMouseDown={(e) => {
        if (!isEditing || readOnly || e.button !== 0) return;
        const target = e.target as HTMLElement;
        if (target.closest('.widget-card, button, input, textarea, select, [role="toolbar"], .react-resizable-handle')) return;
        e.preventDefault();
        setSelectBox({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
      }}
      onMouseUp={finishSelectBox}
      onMouseLeave={() => setSelectBox(null)}
      onClick={(e) => {
        if (boxEndedRef.current) {
          // The click that ends a box keeps what the box picked.
          boxEndedRef.current = false;
          return;
        }
        if (!isDesigner && !readOnly) {
          setSelectedWidgetId(null);
          if (!(e.target as HTMLElement).closest('.widget-card')) {
            clearMultiSelection();
          }
        }
      }}
      // Dropping on an empty board: there's no grid to aim at yet, so it goes top-left.
      // With widgets on the board the grid itself takes the drop (with a placeholder).
      onDragOver={(e) => {
        if (!isEditing || !onDropItem || widgets.length > 0 || !currentCanvasDrag()) return;
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(e) => {
        setIsDragOver(false);
        if (!isEditing || !onDropItem || widgets.length > 0) return;
        const item = droppedCanvasItem(e);
        if (!item) return;
        e.preventDefault();
        suppressPropertiesOpenBriefly();
        endCanvasDrag();
        onDropItem(item, { x: 0, y: 0 });
      }}
      onMouseMove={(e) => {
        if (selectBox) setSelectBox({ ...selectBox, x1: e.clientX, y1: e.clientY });
        if (!onCollabCursorMove || readOnly) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / rect.height));
        const widgetEl = (e.target as HTMLElement).closest('[data-widget-id]');
        const widgetId = widgetEl?.getAttribute('data-widget-id');
        onCollabCursorMove(x, y, widgetId);
      }}
    >
      {/* Multi-select floating toolbar */}
      {selectedWidgetIds.size > 0 && isEditing && (
        <AicserUi>
        <div
          role="toolbar"
          aria-label={td('multi_select_toolbar')}
          className="studio-multi-select-bar fixed bottom-8 left-1/2 z-[1000] flex -translate-x-1/2 items-center gap-2 rounded-lg border bg-popover px-3 py-2 shadow-lg"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <span className="text-[13px] font-semibold">
            {td('multi_select_count', { count: selectedWidgetIds.size })}
          </span>
          <span className="h-4 w-px bg-border" />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={td('multi_select_align_left')}
                disabled={selectedWidgetIds.size < 2}
                onClick={() => alignSelectedWidgets('left')}
              >
                <AlignLeft />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{td('multi_select_align_left')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={td('multi_select_align_top')}
                disabled={selectedWidgetIds.size < 2}
                onClick={() => alignSelectedWidgets('top')}
              >
                <AlignStartVertical />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{td('multi_select_align_top')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={td('multi_select_distribute_horizontal')}
                disabled={selectedWidgetIds.size < 3}
                onClick={() => distributeSelectedWidgets('horizontal')}
              >
                <AlignHorizontalSpaceAround />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{td('multi_select_distribute_horizontal')}</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                size="icon-sm"
                variant="outline"
                aria-label={td('multi_select_distribute_vertical')}
                disabled={selectedWidgetIds.size < 3}
                onClick={() => distributeSelectedWidgets('vertical')}
              >
                <AlignVerticalSpaceAround />
              </Button>
            </TooltipTrigger>
            <TooltipContent>{td('multi_select_distribute_vertical')}</TooltipContent>
          </Tooltip>
          <span className="h-4 w-px bg-border" />
          <Button size="sm" variant="ghost" onClick={clearMultiSelection}>
            {td('multi_select_clear')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              // Charts go from the server for good: asked once, and the button that does it is red.
              dialog.confirm({
                title: td('multi_select_delete_title', { count: selectedWidgetIds.size }),
                content: td('multi_select_delete_body'),
                okText: td('multi_select_delete_ok'),
                okButtonProps: { danger: true },
                onOk: () => bulkDeleteWidgets().catch(() => message.error(td('multi_select_delete_failed'))),
              });
            }}
          >
            <Trash2 />
            {td('multi_select_delete')}
          </Button>
        </div>
        </AicserUi>
      )}

      {selectBox ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed z-[999] rounded-sm border border-primary bg-primary/10"
          style={{
            left: Math.min(selectBox.x0, selectBox.x1),
            top: Math.min(selectBox.y0, selectBox.y1),
            width: Math.abs(selectBox.x1 - selectBox.x0),
            height: Math.abs(selectBox.y1 - selectBox.y0),
          }}
        />
      ) : null}
      <div ref={gridWrapRef}>
      {/* Free placement. Overlap allowed while gesturing so RGL does not cascade
          neighbors downward; on stop we swap or nudge just enough. Escape restores. */}
      <ResponsiveGridLayout
        className="layout"
        layouts={rglLayouts}
        breakpoints={{ lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 }}
        cols={{ lg: 12, md: 12, sm: 12, xs: 12, xxs: 12 }}
        rowHeight={isDesigner ? designerRowHeight : 42}
        margin={isDesigner ? [0, 0] : [8, 8]}
        containerPadding={[0, 0]}
        compactType={null}
        preventCollision={false}
        allowOverlap={true}
        // Not bounded: a widget can be dragged below the lowest one (the canvas grows). Columns
        // still clamp on drop; the page scrolls at the edges while dragging.
        isBounded={false}
        isDraggable={isEditing}
        isResizable={isEditing}
        resizeHandles={['se', 'nw']}
        onLayoutChange={handleLayoutChange}
        onDragStart={beginLayoutGesture}
        onResizeStart={beginLayoutGesture}
        onDragStop={(nextLayout, oldItem, newItem) => {
          endLayoutGesture(nextLayout, newItem?.i, oldItem);
        }}
        onResizeStop={(nextLayout, oldItem, newItem) => {
          endLayoutGesture(nextLayout, newItem?.i, oldItem);
        }}
        draggableHandle=".widget-card-header, .drag-handle"
        draggableCancel=".no-drag"
        // Blocks and saved charts dragged in from the Add panel: a placeholder the item's size
        // follows the pointer, and the item lands exactly there.
        isDroppable={isEditing && Boolean(onDropItem)}
        droppingItem={{ i: '__dropping__', w: currentCanvasDrag()?.w ?? 6, h: currentCanvasDrag()?.h ?? 5 }}
        onDropDragOver={() => {
          const item = currentCanvasDrag();
          return item ? { w: item.w, h: item.h } : false;
        }}
        onDrop={(_layout, item, e) => {
          const dropped = droppedCanvasItem(e as Event);
          endCanvasDrag();
          if (!dropped || !item || !onDropItem) return;
          suppressPropertiesOpenBriefly();
          onDropItem(dropped, { x: item.x, y: item.y });
        }}
      >
        {widgets.map((w) => {
          const isText = w.chartType === 'text';
          const isSelected = selectedWidgetId === w.id;
          const isMultiSelected = selectedWidgetIds.has(w.id);
          const showHeader = shouldShowWidgetHeader(w, { isDesigner }) || editingWidgetId === w.id;
          const crossFilterField = w.chartQuery?.x as string | undefined;
          const isCrossFilterSource =
            !!crossFilterField && getCrossFilterValues(runtimeFilters, crossFilterField).length > 0;

          const isLayoutSlot = isLayoutSlotWidget(w);
          const showQuickBar =
            isSelected && isEditing && !readOnly && !isLayoutSlot && selectedWidgetIds.size <= 1 && Boolean(onUpdateWidget);
          const layoutItem = layout.find((l) => l.i === w.id);
          const canKeyboardMove = isEditing && !w.isLocked && !isLayoutSlot;
          const widgetAriaLabel = layoutItem
            ? `${w.title || w.chartType || 'Widget'}. Column ${layoutItem.x + 1} of ${GRID_COLS}, row ${layoutItem.y + 1}, size ${layoutItem.w} by ${layoutItem.h} grid units.${canKeyboardMove ? ' Use arrow keys to move, Shift plus arrow keys to resize.' : ''}`
            : w.title || w.chartType || 'Widget';

          return (
            <div key={w.id} data-widget-id={w.id} className={isLayoutSlot ? 'dashboard-canvas-slot-placeholder' : undefined}>
              {showQuickBar ? (
                <WidgetQuickBar
                  widget={w}
                  inside={showHeader || w.chartType === 'stat'}
                  menu={isText ? undefined : <WidgetOverflowMenu items={getMenuItems(w.id)} onPick={(key) => handleMenuClick(key, w.id)} />}
                  onUpdate={(patch) => onUpdateWidget?.(w.id, patch)}
                  onDuplicate={() => handleMenuClick('duplicate', w.id)}
                  onDelete={() => handleMenuClick('delete', w.id)}
                />
              ) : null}
              <div
                className={`widget-card ${isSelected ? 'selected' : ''} ${isMultiSelected ? 'multi-selected' : ''} ${isCrossFilterSource ? 'is-cross-filter-source' : ''} ${peerEditingWidgetId === w.id ? 'is-peer-editing' : ''} widget-type-${w.chartType} ${!showHeader ? 'header-hidden' : ''} ${w.chartOptions?.backgroundColor === 'transparent' ? 'is-transparent' : ''} ${isLayoutSlot ? 'is-layout-slot' : ''} ${isFilledStatWidget(w) ? 'stat-filled' : ''}`}
                data-widget-id={w.id}
                role="group"
                aria-label={widgetAriaLabel}
                tabIndex={canKeyboardMove ? 0 : undefined}
                onFocus={canKeyboardMove ? () => setSelectedWidgetId(w.id) : undefined}
                onClick={(e) => {
                  e.stopPropagation();
                  if (readOnly) return;
                  if ((e.shiftKey || e.ctrlKey || e.metaKey) && isEditing) {
                    // Shift / Ctrl / ⌘ click: add to the selection or take out (the one selected joins first).
                    if (!selectedWidgetIds.size && selectedWidgetId && selectedWidgetId !== w.id) {
                      toggleWidgetInSelection(selectedWidgetId);
                    }
                    toggleWidgetInSelection(w.id);
                    return;
                  }
                  // Normal click: clear multi-selection, select single widget
                  clearMultiSelection();
                  setSelectedWidgetId(w.id);
                  openPropertiesIfAllowed();
                }}
                style={{
                  backgroundColor: w.chartOptions?.backgroundColor || undefined,
                  ...(w.chartType === 'text'
                    ? { border: 'none', boxShadow: 'none' }
                    : w.chartOptions?.borderWidth && Number(w.chartOptions.borderWidth) > 0
                      ? {
                          border: `${w.chartOptions.borderWidth}px solid ${w.chartOptions.borderColor || '#d9d9d9'}`,
                        }
                      : {}),
                  ...(w.chartType !== 'text' &&
                  w.chartOptions?.boxShadow &&
                  w.chartOptions.boxShadow !== 'none'
                    ? {
                        boxShadow: ({
                          sm: '0 1px 4px rgba(0,0,0,0.10)',
                          md: '0 4px 12px rgba(0,0,0,0.15)',
                          lg: '0 8px 24px rgba(0,0,0,0.22)',
                        } as Record<string, string>)[w.chartOptions.boxShadow as string],
                      }
                    : {}),
                }}
              >
                <div
                  className={`widget-card-header${typeof w.chartOptions?.subtitle === 'string' && w.chartOptions.subtitle.trim() ? ' widget-card-header-stack' : ''}`}
                  style={{ display: showHeader ? 'flex' : 'none' }}
                >
                  <div className="widget-card-header-titles">
                  {editingWidgetId === w.id ? (
                    <AicserUi>
                    <Input
                      value={tempTitle}
                      onChange={(e) => setTempTitle(e.target.value)}
                      onBlur={saveTitle}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveTitle();
                        if (e.key === 'Escape') setEditingWidgetId(null);
                      }}
                      autoFocus
                      className="no-drag widget-title-input h-7"
                      onClick={(e) => e.stopPropagation()}
                      style={{ width: '100%', fontSize: '14px' }}
                    />
                    </AicserUi>
                  ) : (
                    <span
                      className="widget-card-title no-drag"
                      onDoubleClick={(e) => {
                        if (!isEditing) return;
                        e.preventDefault();
                        e.stopPropagation();
                        startEditing(w);
                      }}
                      title={
                        isEditing
                          ? `${w.title || ''} — Double click to edit`
                          : w.title || undefined
                      }
                      style={{
                        cursor: isEditing ? 'pointer' : 'default',
                        userSelect: 'none',
                        fontWeight: 700,
                        ...cardTitleStyle(w.chartOptions),
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 0,
                      }}
                    >
                      {w.chartOptions?.headerIcon ? (
                        <span
                          className="widget-header-icon"
                          style={{ color: (w.chartOptions.headerIcon as { color?: string })?.color || w.chartOptions?.titleColor || undefined }}
                        >
                          <DashboardIcon icon={w.chartOptions.headerIcon} size={14} />
                        </span>
                      ) : null}
                      {displayTitle(w, tPage as never)}
                    </span>
                  )}
                  {/* Description: edited straight in the card once there is one (Properties adds the first), so
                      selecting a card never changes its size. In the Chart Designer it lives in the toolbar
                      under the chart's name, so it isn't repeated here. */}
                  {!isDesigner && !['text', 'slicer', 'filter', 'divider', 'image'].includes(String(w.chartType)) ? (
                    <InlineText
                      className="widget-card-subtitle"
                      value={typeof w.chartOptions?.subtitle === 'string' ? w.chartOptions.subtitle : ''}
                      placeholder={td('inline_add_description')}
                      editable={isEditing && isSelected && Boolean(w.chartOptions?.subtitle)}
                      multiline
                      onChange={(v) => emitWidgetOptionsPatch(w.id, { subtitle: v || undefined })}
                    />
                  ) : null}
                  </div>

                  {isCrossFilterSource && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="widget-cross-filter-badge">
                          <Filter className="size-3" />
                          {td('cross_filter_source')}
                        </span>
                      </TooltipTrigger>
                      <TooltipContent>{td('cross_filter_source_tooltip')}</TooltipContent>
                    </Tooltip>
                  )}

                  {w.isLocked && isEditing && (
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <span className="mr-1 inline-flex text-muted-foreground">
                          <Lock className="size-3" />
                        </span>
                      </TooltipTrigger>
                      <TooltipContent><UiText s="Widget is locked — right-click to unlock" /></TooltipContent>
                    </Tooltip>
                  )}

                  {(selectedWidgetId === w.id && !editingWidgetId && !showQuickBar) && (
                    <WidgetOverflowMenu
                      items={(isEditing
                        ? getMenuItems(w.id)
                        : getMenuItems(w.id).filter((item: CanvasMenuItem) => {
                            if (!item || item.type === 'divider') return false;
                            return ['focus', 'view-table', 'explain', 'watch', 'export-data', 'export-image'].includes(String(item.key));
                          })) as CanvasMenuItem[]}
                      onPick={(key) => handleMenuClick(key, w.id)}
                    />
                  )}
                </div>

                {isEditing && (
                <div className="drag-handle-icon drag-handle middle-top">
                  <GripVertical className="size-3.5 rotate-90" />
                </div>
                )}

                {/* Text: title lives inside TextWidget; keep ⋯ menu when selected */}
                {isText && isSelected && (
                  <div className="widget-text-floating-actions no-drag">
                    <WidgetOverflowMenu
                      items={(isEditing
                        ? getMenuItems(w.id)
                        : getMenuItems(w.id).filter((item: CanvasMenuItem) => {
                            if (!item || item.type === 'divider') return false;
                            return ['focus', 'view-table', 'explain', 'watch', 'export-data', 'export-image'].includes(String(item.key));
                          })) as CanvasMenuItem[]}
                      onPick={(key) => handleMenuClick(key, w.id)}
                    />
                  </div>
                )}

              <div className="widget-card-body no-drag">
                <LazyWidgetMount>
                  <DashboardWidgetCell
                    widget={w}
                    dashboardId={dashboardId}
                    runtimeFilters={runtimeFilters}
                    readOnly={readOnly}
                    onCrossFilter={onCrossFilter}
                    onClearDateFilters={onClearDateFilters}
                    onWidgetChartClick={onWidgetChartClick}
                    interactive={!isEditing}
                    onUpdateConfig={
                      readOnly
                        ? undefined
                        : (updates) => {
                            if (updates && typeof updates === 'object' && '__widgetTitle' in updates) {
                              onUpdateWidget?.(w.id, {
                                title: String((updates as { __widgetTitle?: unknown }).__widgetTitle ?? ''),
                              });
                              return;
                            }
                            onUpdateWidget?.(w.id, {
                              chartOptions: { ...(w.chartOptions || {}), ...updates },
                            });
                          }
                    }
                    isDesigner={isDesigner}
                    isSelected={selectedWidgetId === w.id}
                  />
                </LazyWidgetMount>
              </div>
              {(isEditing && isSelected && chartSource(w.chartOptions)) || isDesigner ? (
                <div className="widget-card-footnote">
                  <InlineText
                    value={
                      typeof w.chartOptions?.sourceNote === 'string'
                        ? w.chartOptions.sourceNote
                        : chartSource(w.chartOptions)
                    }
                    placeholder={td('inline_add_source')}
                    editable
                    multiline
                    maxLength={300}
                    onChange={(v) =>
                      emitWidgetOptionsPatch(w.id, sourcePatch(w.chartOptions, v || undefined))
                    }
                  />
                </div>
              ) : (
                <WidgetFootnote note={chartSource(w.chartOptions)} />
              )}
              </div>
            </div>
          );
        })}
      </ResponsiveGridLayout>
      </div>

      {widgets.length === 0 && isEditing && (
        <div className="canvas-empty">
          <div className="canvas-empty-content">
            <WidgetBlockPicker
              variant="canvas"
              onSelect={(template) => onAddWidget(template)}
              onApplyStoryStarter={onApplyStoryStarter}
              hideBlocks={Boolean(onOpenAddPanel)}
            />
            {onOpenAddPanel ? (
              <AicserUi>
                <Button className="mt-4" onClick={onOpenAddPanel}>
                  <Plus />
                  {tPage('empty_add')}
                </Button>
              </AicserUi>
            ) : null}
          </div>
        </div>
      )}


      {/* Widget Focus / View Full Modal — size by widget type; stay above studio chrome */}
      {focusedWidgetId && (() => {
        const fw = widgets.find((w) => w.id === focusedWidgetId);
        if (!fw) return null;
        const chartType = String(fw.chartType || '').toLowerCase();
        const isKpi = chartType === 'stat' || chartType === 'gauge' || chartType === 'kpi';
        const isPie = chartType === 'pie' || chartType === 'donut';
        const isTableish = chartType === 'table' || chartType === 'pivot' || chartType === 'heatmap';
        const isChrome =
          chartType === 'text' ||
          chartType === 'image' ||
          chartType === 'divider' ||
          chartType === 'filter' ||
          chartType === 'slicer';

        let modalWidth: number | string = 880;
        let bodyMinHeight = 420;
        let bodyMaxHeight = 'min(72vh, 560px)';
        if (isKpi) {
          modalWidth = 480;
          bodyMinHeight = 240;
          bodyMaxHeight = 'min(50vh, 320px)';
        } else if (isPie) {
          modalWidth = 640;
          bodyMinHeight = 360;
          bodyMaxHeight = 'min(65vh, 480px)';
        } else if (isTableish) {
          modalWidth = 'min(960px, 92vw)';
          bodyMinHeight = 360;
          bodyMaxHeight = 'min(75vh, 640px)';
        } else if (isChrome) {
          modalWidth = 640;
          bodyMinHeight = 200;
          bodyMaxHeight = 'min(55vh, 400px)';
        }

        return (
          <Dialog open onOpenChange={(open) => { if (!open) handleExitFocus(); }}>
            <DialogContent
              className={`studio-widget-inspect-modal z-[1200] max-w-none gap-3 p-4${isKpi ? ' studio-widget-inspect-modal--kpi' : ''}`}
              style={{ width: modalWidth }}
            >
              <DialogHeader>
                <DialogTitle className="flex items-center gap-2">
                  <Minimize2 className="size-4" />
                  <span>{fw.title || td('focus_widget')}</span>
                </DialogTitle>
              </DialogHeader>
              <div
                className="studio-widget-inspect-host flex flex-col"
                style={{ minHeight: bodyMinHeight, maxHeight: bodyMaxHeight }}
              >
                <DashboardWidgetCell
                  widget={fw}
                  dashboardId={dashboardId}
                  runtimeFilters={runtimeFilters}
                  readOnly={readOnly}
                  onCrossFilter={onCrossFilter}
                  onClearDateFilters={onClearDateFilters}
                  onWidgetChartClick={onWidgetChartClick}
                  isDesigner={isDesigner}
                  isSelected
                />
              </div>
            </DialogContent>
          </Dialog>
        );
      })()}

      {/* View Table Modal — width scales with columns; scroll inside, not the whole app chrome */}
      {tableWidgetId && (() => {
        const tw = widgets.find((w) => w.id === tableWidgetId);
        if (!tw) return null;
        const rows = normalizeToRows(tw.chartData, tw);
        const keys = rows.length ? Object.keys(rows[0]) : [];
        const columns = keys.map((key) => ({
          title: columnHeaderFromKey(key),
          dataIndex: key,
          key,
          ellipsis: true,
          render: (val: unknown) => {
            if (val === null || val === undefined) return '—';
            if (typeof val === 'object') return JSON.stringify(val);
            if (typeof val === 'number' && Number.isFinite(val)) {
              return formatNumber(val, { decimals: 2, compact: false });
            }
            if (typeof val === 'string' && val.trim() !== '' && !Number.isNaN(Number(val))) {
              const n = Number(val);
              if (Number.isFinite(n)) return formatNumber(n, { decimals: 2, compact: false });
            }
            return String(val);
          },
        }));
        const modalWidth = Math.min(960, Math.max(520, 160 + keys.length * 120));
        const scrollY = Math.min(520, Math.max(200, Math.min(rows.length, 14) * 38 + 8));
        return (
          <Dialog open onOpenChange={(open) => { if (!open) setTableWidgetId(null); }}>
            <DialogContent
              className="studio-widget-inspect-modal studio-widget-inspect-modal--table z-[1200] max-w-none"
              style={{ width: modalWidth }}
            >
              <DialogHeader>
                <DialogTitle>
                  {td('view_table')}
                  <span className="ml-2 text-[13px] font-normal opacity-65">
                    {tw.title || 'Widget'} · {rows.length} {rows.length === 1 ? 'row' : 'rows'}
                  </span>
                </DialogTitle>
              </DialogHeader>
              <WidgetRowsTable
                rows={rows as Record<string, unknown>[]}
                scrollY={scrollY}
                columns={columns.map((column) => ({
                  key: String(column.key),
                  title: String(column.title),
                  render: column.render,
                }))}
              />
            </DialogContent>
          </Dialog>
        );
      })()}
      <WatchNumberModal open={watchTarget != null} target={watchTarget} onClose={() => setWatchTarget(null)} />
    </div>
  );
}

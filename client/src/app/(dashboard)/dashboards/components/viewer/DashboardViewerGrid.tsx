'use client';

import { CrossFilterChips } from './CrossFilterChips';
import { cardTitleStyle, chartSource } from '../../utils/chartAnnotations';
import { WidgetFootnote } from '../WidgetFootnote';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { displayTitle } from '../../utils/widgetAutoTitle';
import { Responsive } from 'react-grid-layout';
import { SettledWidthProvider } from '../../Canvas/settledWidth';
import { DashboardWidgetCell } from '../DashboardWidgetCell';
import { LazyWidgetMount } from '../LazyWidgetMount';
import { shouldShowWidgetHeader } from '../../utils/widgetCardHelpers';
import { DashboardIcon } from '../../icons';
import '../../icons/IconPicker.css';
import useBreakpoint from '@/hooks/useBreakpoint';
import type { LayoutItem, RuntimeFilter, WidgetInstance } from '../../stores/useDashboardStore';

// Re-lays out once the width settles, not on every frame of a panel opening.
const ResponsiveGridLayout = SettledWidthProvider(Responsive);

type Props = {
  widgets: WidgetInstance[];
  layout: LayoutItem[];
  dashboardId: string;
  runtimeFilters: RuntimeFilter[];
  onCrossFilter: (field: string, value: unknown) => void;
  onWidgetChartClick?: (widget: WidgetInstance, field: string, value: unknown, shiftKey: boolean) => void;
  onRetryWidget?: (widgetId: string) => void;
  onClearDateFilters?: () => void;
  refreshing?: boolean;
  canvasMinHeight?: string;
  /** The page shows every active filter itself (shared and embedded viewer). */
  hideFilterChips?: boolean;
  /**
   * 'preserve' keeps the Studio-authored 12-column x/y/w/h verbatim (just
   * shrinking cell width) — right for desktop/tablet. 'preview' reflows into
   * a type-aware stacked layout — right for phones, where 12 fixed columns
   * become illegibly cramped. Omit (or pass 'auto', the default) to let the
   * grid decide from actual viewport width — this was previously a real prop
   * with a real 'preview' implementation that zero call sites ever passed,
   * so every dashboard silently rendered 'preserve' on every device. An
   * explicit 'preserve' | 'preview' is still honored for a future "preview
   * as mobile" toggle in Studio.
   */
  layoutMode?: 'preserve' | 'preview' | 'auto';
  /** Passed straight through to each DashboardWidgetCell — see its own doc comment. */
  hideInteractionHint?: boolean;
  /** Mount every widget immediately (feed/embed detail). Lazy IO can miss tiles in overflow-clipped ancestors. */
  eagerMount?: boolean;
  /**
   * Grow rows so a short design fills a stage instead of sitting small in empty space:
   * 'stage' fills a comfortable share of the window, 'screen' the rest of the window below
   * the grid (full screen). Rows never shrink below the authored height.
   */
  fit?: 'none' | 'stage' | 'screen';
};

const ROW_HEIGHT = 42;
const ROW_GAP = 8;
const MAX_FIT_ROW_HEIGHT = 160;

/** Row height that makes `rows` fill the target height, measured from the window. */
function useFitRowHeight(ref: React.RefObject<HTMLDivElement | null>, rows: number, fit: 'none' | 'stage' | 'screen') {
  const [rowHeight, setRowHeight] = useState(ROW_HEIGHT);
  useEffect(() => {
    if (fit === 'none' || rows <= 0) {
      setRowHeight(ROW_HEIGHT);
      return;
    }
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      const target =
        fit === 'screen'
          ? window.innerHeight - el.getBoundingClientRect().top - 16
          : Math.min(720, Math.max(360, window.innerHeight * 0.62));
      const next = Math.floor((target - (rows - 1) * ROW_GAP) / rows);
      setRowHeight(Math.min(MAX_FIT_ROW_HEIGHT, Math.max(ROW_HEIGHT, next)));
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [ref, rows, fit]);
  return rowHeight;
}

function getPreviewWidgetHeight(widget: WidgetInstance, sourceLayout?: LayoutItem): number {
  if (widget.chartType === 'divider') return 2;
  if (widget.chartType === 'stat') return 4;
  if (widget.chartType === 'text' || widget.chartType === 'image') return 5;
  return Math.min(8, Math.max(6, sourceLayout?.h || 7));
}

export function buildPreviewLayout(
  widgets: WidgetInstance[],
  sourceLayout: LayoutItem[],
  columns: number,
  columnCount: number
): LayoutItem[] {
  const sourceById = new Map(sourceLayout.map((item) => [item.i, item]));
  const orderedWidgets = [...widgets].sort((left, right) => {
    const leftPosition = sourceById.get(left.id);
    const rightPosition = sourceById.get(right.id);

    if (!leftPosition && !rightPosition) return 0;
    if (!leftPosition) return 1;
    if (!rightPosition) return -1;

    return leftPosition.y - rightPosition.y || leftPosition.x - rightPosition.x;
  });
  const result: LayoutItem[] = [];
  let rowY = 0;
  // One card per row on phones, except KPIs: two small number cards share a row (Power BI /
  // Looker mobile), so a phone shows the headline numbers without scrolling past each one.
  const isKpi = (w: WidgetInstance) => w.chartType === 'stat' || w.chartType === 'gauge';
  const pairKpis = columnCount === 1 && columns >= 4;
  let index = 0;
  while (index < orderedWidgets.length) {
    let rowWidgets = orderedWidgets.slice(index, index + columnCount);
    if (pairKpis && isKpi(orderedWidgets[index]) && orderedWidgets[index + 1] && isKpi(orderedWidgets[index + 1])) {
      rowWidgets = [orderedWidgets[index], orderedWidgets[index + 1]];
    }
    const itemWidth = Math.floor(columns / rowWidgets.length);
    const rowHeight = Math.max(
      ...rowWidgets.map((widget) => getPreviewWidgetHeight(widget, sourceById.get(widget.id)))
    );

    rowWidgets.forEach((widget, columnIndex) => {
      result.push({
        i: widget.id,
        x: columnIndex * itemWidth,
        y: rowY,
        w: itemWidth,
        h: rowHeight,
      });
    });
    rowY += rowHeight;
    index += rowWidgets.length;
  }

  return result;
}

/** Widgets the author hid from phones (Format → Hide on phones). */
export function phoneWidgets(widgets: WidgetInstance[]): WidgetInstance[] {
  return widgets.filter((w) => (w.chartOptions as { hideOnMobile?: boolean } | undefined)?.hideOnMobile !== true);
}

export function DashboardViewerGrid({
  widgets,
  layout,
  dashboardId,
  runtimeFilters,
  onCrossFilter,
  onWidgetChartClick,
  onRetryWidget,
  onClearDateFilters,
  refreshing = false,
  canvasMinHeight = 'auto',
  hideFilterChips = false,
  layoutMode = 'auto',
  hideInteractionHint = false,
  eagerMount = false,
  fit = 'none',
}: Props) {
  const screens = useBreakpoint();
  // Narrow screens: tablet (< 992px) and mobile (< 768px)
  const isNarrowScreen = screens.lg === false;
  const shouldReflow = layoutMode === 'preview' || (layoutMode === 'auto' && isNarrowScreen);
  // Phones (and "preview as mobile") leave out what the author hid from phones; tablets keep all.
  const isPhone = layoutMode === 'preview' || (layoutMode === 'auto' && screens.md === false);
  const allWidgets = widgets;
  widgets = useMemo(() => (isPhone ? phoneWidgets(allWidgets) : allWidgets), [isPhone, allWidgets]);

  const tPage = useTranslations('dashboards_page');
  const responsiveLayouts = useMemo(() => {
    if (layoutMode === 'preserve') {
      return {
        lg: layout,
        md: layout,
        sm: layout,
        xs: layout,
        xxs: layout,
      };
    }

    if (layoutMode === 'preview') {
      return {
        lg: buildPreviewLayout(widgets, layout, 12, 2),
        md: buildPreviewLayout(widgets, layout, 10, 2),
        sm: buildPreviewLayout(widgets, layout, 6, 1),
        xs: buildPreviewLayout(widgets, layout, 4, 1),
        xxs: buildPreviewLayout(widgets, layout, 2, 1),
      };
    }

    // layoutMode === 'auto' (default):
    // Preserves desktop 12-column authored layout on large screens,
    // but reflows cleanly on tablet (10 cols, 2 per row) and mobile (1 per row)
    // so charts are spacious, legible, and easy to view.
    // View looks exactly like Edit wherever the design fits (768 px and wider): only phones and
    // portrait tablets reflow, one card per row.
    return {
      lg: layout,
      md: layout,
      sm: buildPreviewLayout(widgets, layout, 6, 1),
      xs: buildPreviewLayout(widgets, layout, 4, 1),
      xxs: buildPreviewLayout(widgets, layout, 2, 1),
    };
  }, [layout, layoutMode, widgets]);

  const wrapperRef = useRef<HTMLDivElement>(null);
  const designRows = useMemo(() => (layout.length ? Math.max(...layout.map((item) => item.y + item.h)) : 0), [layout]);
  // Reflowed phone layouts stack cards at their own heights; only the authored design is stretched.
  const rowHeight = useFitRowHeight(wrapperRef, designRows, shouldReflow ? 'none' : fit);

  const responsiveCols = useMemo(() => {
    if (layoutMode === 'preserve') {
      return { lg: 12, md: 12, sm: 12, xs: 12, xxs: 12 };
    }
    if (layoutMode === 'preview') return { lg: 12, md: 10, sm: 6, xs: 4, xxs: 2 };
    return { lg: 12, md: 12, sm: 6, xs: 4, xxs: 2 };
  }, [layoutMode]);

  return (
    <div ref={wrapperRef} className="dashboard-canvas-wrapper dashboard-viewer-canvas" style={{ minHeight: canvasMinHeight }}>
      {!hideFilterChips ? (
        <CrossFilterChips runtimeFilters={runtimeFilters} onRemove={(field) => onCrossFilter(field, null)} />
      ) : null}
      <ResponsiveGridLayout
        className="layout"
        style={{ opacity: refreshing ? 0.72 : 1, transition: 'opacity 0.2s ease' }}
        layouts={{
          lg: responsiveLayouts.lg.map((item) => ({ ...item, static: true })),
          md: responsiveLayouts.md.map((item) => ({ ...item, static: true })),
          sm: responsiveLayouts.sm.map((item) => ({ ...item, static: true })),
          xs: responsiveLayouts.xs.map((item) => ({ ...item, static: true })),
          xxs: responsiveLayouts.xxs.map((item) => ({ ...item, static: true })),
        }}
        breakpoints={{ lg: 1200, md: 996, sm: 768, xs: 480, xxs: 0 }}
        cols={responsiveCols}
        rowHeight={rowHeight}
        margin={[ROW_GAP, ROW_GAP]}
        containerPadding={[0, 0]}
        isDraggable={false}
        isResizable={false}
        // Never re-pack the author's design (Edit doesn't); reflowed phone layouts are packed already.
        compactType={null}
        preventCollision={layoutMode === 'preserve'}
        useCSSTransforms
      >
        {widgets.map((widget) => {
          const showHeader = shouldShowWidgetHeader(widget);

          return (
            <div key={widget.id}>
              <div className={`widget-card widget-type-${widget.chartType} ${!showHeader ? 'header-hidden' : ''}`}>
                {showHeader && (
                  <div className="widget-card-header widget-card-header-stack">
                    <div className="widget-card-header-titles">
                      <span className="widget-card-title" style={{ display: 'inline-flex', alignItems: 'center', ...cardTitleStyle(widget.chartOptions) }}>
                        {widget.chartOptions?.headerIcon ? (
                          <span className="widget-header-icon">
                            <DashboardIcon icon={widget.chartOptions.headerIcon} size={14} />
                          </span>
                        ) : null}
                        {displayTitle(widget, tPage as never)}
                      </span>
                      {typeof widget.chartOptions?.subtitle === 'string' && widget.chartOptions.subtitle.trim() ? (
                        <span className="widget-card-subtitle">{widget.chartOptions.subtitle}</span>
                      ) : null}
                    </div>
                  </div>
                )}
                <div className="widget-card-body no-drag">
                  {eagerMount ? (
                    <DashboardWidgetCell
                      widget={widget}
                      dashboardId={dashboardId}
                      runtimeFilters={runtimeFilters}
                      readOnly
                      onCrossFilter={onCrossFilter}
                      onWidgetChartClick={onWidgetChartClick}
                      onRetryWidget={onRetryWidget}
                      onClearDateFilters={onClearDateFilters}
                      hideInteractionHint={hideInteractionHint}
                    />
                  ) : (
                    <LazyWidgetMount>
                      <DashboardWidgetCell
                        widget={widget}
                        dashboardId={dashboardId}
                        runtimeFilters={runtimeFilters}
                        readOnly
                        onCrossFilter={onCrossFilter}
                        onWidgetChartClick={onWidgetChartClick}
                        onRetryWidget={onRetryWidget}
                      onClearDateFilters={onClearDateFilters}
                        hideInteractionHint={hideInteractionHint}
                      />
                    </LazyWidgetMount>
                  )}
                </div>
                <WidgetFootnote note={chartSource(widget.chartOptions)} />
              </div>
            </div>
          );
        })}
      </ResponsiveGridLayout>
    </div>
  );
}

export default DashboardViewerGrid;

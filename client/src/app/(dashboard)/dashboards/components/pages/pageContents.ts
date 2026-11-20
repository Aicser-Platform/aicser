import type { DashboardPageItem } from '../DashboardPageTabs';
import type { LayoutItem, WidgetInstance } from '../../stores/dashboardStoreTypes';
import { filterVisibleWidgets } from '../../utils/dashboardViewerScope';

export type ThumbBlock = { id: string; x: number; y: number; w: number; h: number; kind: 'kpi' | 'chart' | 'table' | 'text' | 'control' | 'media' };
export type PageIcon = 'kpi' | 'chart' | 'table' | 'map' | 'text' | 'empty';
export type PageSummary = { page: DashboardPageItem; blocks: ThumbBlock[]; rows: number; titles: string[]; icon: PageIcon };

/** An icon that says what a page mostly holds, so navigation reads at a glance with no setup. */
function iconFor(widgets: WidgetInstance[]): PageIcon {
  if (!widgets.length) return 'empty';
  if (widgets.some((w) => w.chartType === 'geo')) return 'map';
  const count = (kinds: string[]) => widgets.filter((w) => kinds.includes(w.chartType)).length;
  const kpi = count(['stat', 'gauge', 'bullet']);
  const table = count(['table']);
  const text = count(['text', 'divider', 'image', 'embed']);
  const chart = widgets.length - kpi - table - text - count(['slicer', 'filter']);
  const best = Math.max(kpi, table, text, chart);
  if (best === 0) return 'text';
  return chart === best ? 'chart' : kpi === best ? 'kpi' : table === best ? 'table' : 'text';
}

const KIND: Record<string, ThumbBlock['kind']> = {
  stat: 'kpi',
  gauge: 'kpi',
  bullet: 'kpi',
  table: 'table',
  text: 'text',
  divider: 'text',
  slicer: 'control',
  filter: 'control',
  image: 'media',
  embed: 'media',
};

/** What is on each page, as boxes in their real places: enough to recognise a page at a glance. */
export function summarizePages(
  pages: DashboardPageItem[],
  widgets: WidgetInstance[],
  layout: LayoutItem[],
  defaultPageId: string | null
): PageSummary[] {
  const byId = new Map(layout.map((l) => [l.i, l]));
  return pages.map((page) => {
    const onPage = filterVisibleWidgets(widgets, layout, page.id, pages, defaultPageId);
    const blocks: ThumbBlock[] = onPage
      .map((w) => {
        const l = byId.get(w.id);
        return l ? { id: w.id, x: l.x, y: l.y, w: l.w, h: l.h, kind: KIND[w.chartType] ?? 'chart' } : null;
      })
      .filter((b): b is ThumbBlock => b !== null);
    const rows = Math.max(8, ...blocks.map((b) => b.y + b.h));
    const titles = onPage
      .filter((w) => !['text', 'divider', 'slicer', 'filter', 'image', 'embed'].includes(w.chartType) && w.title)
      .map((w) => w.title);
    return { page, blocks, rows, titles, icon: iconFor(onPage) };
  });
}

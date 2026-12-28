/**
 * Same as the desktop app's `@aicser/shared/dashboards/widgetMinSize` (copied, never imported by path).
 *
 * The smallest a widget can be resized to on the 12-column grid (42 px rows), by type: below it a chart's axes and
 * legend, a table's rows or a map no longer fit and the card looks broken. A note or a number can be small.
 */
export interface MinSize {
  w: number;
  h: number;
}

const BY_TYPE: Record<string, MinSize> = {
  text: { w: 1, h: 1 },
  stat: { w: 2, h: 2 },
  slicer: { w: 2, h: 2 },
  filter: { w: 2, h: 2 },
  gauge: { w: 2, h: 3 },
  table: { w: 3, h: 3 },
  pie: { w: 3, h: 3 },
  donut: { w: 3, h: 3 },
  funnel: { w: 3, h: 3 },
  treemap: { w: 3, h: 3 },
  geo: { w: 4, h: 4 },
  map: { w: 4, h: 4 },
};

/** Any other chart (bar, line, area, scatter, …). */
const CHART: MinSize = { w: 3, h: 3 };

export const widgetMinSize = (chartType: string | null | undefined): MinSize =>
  BY_TYPE[String(chartType ?? '')] ?? CHART;

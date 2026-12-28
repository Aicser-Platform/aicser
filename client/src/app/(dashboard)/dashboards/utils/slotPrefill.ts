import { isIdentifierColumn } from '@/utils/identifierColumn';
import type { SchemaInfo } from '@/stores/useDataSourceStore';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import type { LayoutSlotKind } from './layoutScaffolds';

type Table = NonNullable<SchemaInfo['tables']>[number];

const NUMERIC = /int|float|double|decimal|numeric|real|number|money/i;
const TEXT = /char|text|string|varchar|enum/i;
const DATE = /date|time/i;
const KEY = /(^id$|_id$|_key$|_code$|^uuid$)/i;

const words = (col: string) => {
  const w = col.replace(/[_-]+/g, ' ').trim();
  return w ? w[0].toUpperCase() + w.slice(1) : col;
};

/** The table a starter layout is filled from: the biggest one with a measure to add up. */
export function starterTable(schema: SchemaInfo | null | undefined): Table | null {
  const tables = (schema?.tables ?? []).filter((t) => t.columns?.length);
  const measured = tables.filter((t) => t.columns.some((c) => NUMERIC.test(c.type) && !KEY.test(c.name)));
  const pool = measured.length ? measured : tables;
  return [...pool].sort((a, b) => (b.rowCount ?? 0) - (a.rowCount ?? 0))[0] ?? null;
}

/**
 * Empty layout slots filled from the selected source: KPIs (row count, then totals of its measures) and a chart
 * (by month when the table has a date, else by its first category), so a layout starts with numbers instead of
 * five blocks to connect one by one. Slots with nothing to fill stay as they are.
 */
export function prefillSlots(
  slots: WidgetInstance[],
  source: { id: string; schema?: SchemaInfo | null } | null
): WidgetInstance[] {
  const table = source ? starterTable(source.schema) : null;
  if (!source || !table) return slots;
  const tableName = table.schema && !table.name.includes('.') ? `${table.schema}.${table.name}` : table.name;
  const measures = table.columns.filter((c) => NUMERIC.test(c.type) && !KEY.test(c.name) && !isIdentifierColumn(c.name)).map((c) => c.name);
  const category = table.columns.find((c) => TEXT.test(c.type) && !KEY.test(c.name))?.name;
  const date = table.columns.find((c) => DATE.test(c.type))?.name;
  const label = words(table.name.split('.').pop() ?? table.name);
  const kpis = [
    { title: label, chartQuery: { yMetric: 'count' as const } },
    ...measures.slice(0, 3).map((m) => ({ title: `Total ${words(m).toLowerCase()}`, chartQuery: { yMetrics: [{ field: m, aggregation: 'sum' }] } })),
  ];
  let kpi = 0;
  let charts = 0;
  return slots.map((slot) => {
    const kind = (slot.chartOptions as { slotKind?: LayoutSlotKind } | undefined)?.slotKind ?? 'any';
    const base = { id: slot.id, dataSourceId: source.id, chartOptions: {} as Record<string, unknown> };
    if (kind === 'kpi' && kpi < kpis.length) {
      const k = kpis[kpi++]!;
      return { ...base, chartType: 'stat', title: k.title, chartQuery: { ...k.chartQuery, tableName, dataSourceId: source.id } } as WidgetInstance;
    }
    if ((kind === 'chart' || kind === 'table' || kind === 'any') && charts === 0 && (date || category)) {
      charts += 1;
      const measure = measures[0];
      const y = measure ? { yMetrics: [{ field: measure, aggregation: 'sum' }] } : { yMetric: 'count' as const };
      const what = measure ? words(measure).toLowerCase() : 'rows';
      return date
        ? ({ ...base, chartType: 'line', title: `${words(what)} by month`, chartQuery: { x: date, xGrain: 'month', ...y, sortBy: 'x', sortOrder: 'asc', tableName, dataSourceId: source.id } } as WidgetInstance)
        : ({ ...base, chartType: 'bar', title: `${words(what)} by ${words(category!).toLowerCase()}`, chartQuery: { x: category, ...y, sortBy: 'y', sortOrder: 'desc', limit: 12, tableName, dataSourceId: source.id } } as WidgetInstance);
    }
    return slot;
  });
}

import type { DashboardFilter } from '@/types/dashboard';
import { presetRangeByKey, type DatePresetKey } from './dateFilterPresets';

type RawDashboardFilter = Partial<DashboardFilter> & {
  label?: unknown;
  default?: unknown;
  multi?: unknown;
  type?: unknown;
};

type FilterContextWidget = {
  dataSourceId?: string;
  chartQuery?: Record<string, unknown>;
};

type FilterDataContext = {
  dataSourceId?: string;
  tableName?: string;
  /**
   * All dashboard widgets, used to resolve each filter's own data source by
   * which widget's chartQuery actually references its field - a dashboard
   * spanning more than one table can't correctly bind every filter to
   * whichever widget happens to be first (the flat dataSourceId/tableName
   * fallback above). Falls back to that flat context when no widget
   * references the field (e.g. a brand-new filter not yet used anywhere).
   */
  widgets?: FilterContextWidget[];
};

function metricListHasField(list: unknown, field: string): boolean {
  return Array.isArray(list) && list.some((m) => m && typeof m === 'object' && (m as { field?: unknown }).field === field);
}

function widgetReferencesField(widget: FilterContextWidget, field: string): boolean {
  const cq = widget.chartQuery;
  if (!cq) return false;
  if (cq.x === field || cq.groupField === field) return true;
  return (
    metricListHasField(cq.yMetrics, field) ||
    metricListHasField(cq.yMetricsSecondary, field) ||
    metricListHasField(cq.xMetrics, field)
  );
}

function resolveFieldContext(field: string, context: FilterDataContext): { dataSourceId?: string; tableName?: string } {
  const match = context.widgets?.find((w) => w.dataSourceId && widgetReferencesField(w, field));
  if (match) {
    return { dataSourceId: match.dataSourceId, tableName: match.chartQuery?.tableName as string | undefined };
  }
  return { dataSourceId: context.dataSourceId, tableName: context.tableName };
}

const DATE_PRESET_ALIASES: Record<string, DatePresetKey> = {
  today: 'today',
  yesterday: 'yesterday',
  last_7_days: 'last7',
  last7: 'last7',
  last_30_days: 'last30',
  last30: 'last30',
  mtd: 'mtd',
  qtd: 'qtd',
  this_month: 'thisMonth',
  last_month: 'lastMonth',
  this_quarter: 'thisQtr',
  last_quarter: 'lastQtr',
  this_year: 'thisYear',
  ytd: 'ytd',
};

/** A saved default like "last_30_days" (a window relative to today), not fixed dates. */
export function isRelativeDatePreset(value: unknown): boolean {
  return typeof value === 'string' && Boolean(DATE_PRESET_ALIASES[value.trim()]);
}

function normalizeType(type: unknown, multi: unknown): DashboardFilter['type'] {
  switch (String(type || '').trim()) {
    case 'date_range':
    case 'dateRange':
      return 'dateRange';
    case 'date':
      return 'date';
    case 'slider':
    case 'numeric_range':
      return 'slider';
    case 'search':
      return 'search';
    case 'checkbox':
      return 'checkbox';
    case 'select':
      return multi === true ? 'checkbox' : 'dropdown';
    case 'dropdown':
      return 'dropdown';
    default:
      return multi === true ? 'checkbox' : 'dropdown';
  }
}

function normalizeDefault(type: DashboardFilter['type'], value: unknown): unknown {
  if (type !== 'dateRange' || typeof value !== 'string') return value;
  const preset = DATE_PRESET_ALIASES[value.trim()];
  if (!preset) return value;
  const range = presetRangeByKey(preset);
  return [range.from, range.to];
}

export function normalizeDashboardFilters(raw: unknown, context: FilterDataContext = {}): DashboardFilter[] {
  if (!Array.isArray(raw)) return [];

  return raw.flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object') return [];
    const filter = entry as RawDashboardFilter;
    const field = typeof filter.field === 'string' ? filter.field.trim() : '';
    if (!field) return [];

    const type = normalizeType(filter.type, filter.multi);
    const name =
      (typeof filter.name === 'string' && filter.name.trim()) ||
      (typeof filter.label === 'string' && filter.label.trim()) ||
      field.replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
    // A relative preset ("last_30_days") is the intent; dates stored beside it are only what it
    // meant on the day it was saved. Re-evaluate the preset on every load, never the stale dates.
    const presetDefault =
      type === 'dateRange' && typeof filter.default === 'string' && DATE_PRESET_ALIASES[filter.default.trim()]
        ? filter.default
        : undefined;
    const defaultValue = presetDefault ?? filter.defaultValue ?? filter.default;
    const fieldContext = resolveFieldContext(field, context);

    return [
      {
        ...filter,
        id: (typeof filter.id === 'string' && filter.id.trim()) || `dashboard_filter_${index}_${field}`,
        field,
        name,
        type,
        defaultValue: normalizeDefault(type, defaultValue),
        isGlobal: filter.isGlobal ?? true,
        dataSourceId: filter.dataSourceId || fieldContext.dataSourceId,
        tableName: filter.tableName || fieldContext.tableName,
      } as DashboardFilter,
    ];
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const str = (value: unknown) => (typeof value === 'string' ? value.trim() : '');

/** The same column of the same table and source: one filter, whichever app saved it. */
const sameColumn = (a: DashboardFilter, b: DashboardFilter) =>
  a.field.toLowerCase() === b.field.toLowerCase() &&
  String(a.dataSourceId ?? '') === String(b.dataSourceId ?? '') &&
  (a.tableName ?? '').toLowerCase() === (b.tableName ?? '').toLowerCase();

/**
 * Filters the desktop app saved on a column (`config.sql_filters` with a `column`), as this app's filters.
 * Its other filters fill marks in the widgets' own SQL, which only the desktop does.
 */
export function desktopColumnFilters(raw: unknown): DashboardFilter[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): DashboardFilter[] => {
    if (!isRecord(entry) || entry.hidden === true || !isRecord(entry.column)) return [];
    const column = entry.column;
    const field = str(column.name);
    const dataSourceId = str(column.dataSourceId);
    const tableName = Array.isArray(column.tables) ? str(column.tables[0]) : '';
    // A year of a date has no control here; names the chart SQL builder can't take are left out.
    if (!/^[\w.]+$/.test(field) || !dataSourceId || !tableName || column.part === 'year') return [];
    const type: DashboardFilter['type'] =
      entry.type === 'range'
        ? column.kind === 'date'
          ? 'dateRange'
          : 'slider'
        : entry.single === true
          ? 'dropdown'
          : 'checkbox';
    if (entry.type !== 'range' && entry.type !== 'choice') return [];
    return [
      {
        id: `desktop_${str(entry.id) || field}`,
        name: str(entry.label) || field,
        type,
        field,
        isGlobal: true,
        dataSourceId,
        tableName,
      },
    ];
  });
}

/** A dashboard's filters: its own, then the desktop app's on a column that isn't filtered already. */
export function dashboardConfigFilters(
  config: Record<string, unknown> | null | undefined,
  context: FilterDataContext = {},
): DashboardFilter[] {
  const own = normalizeDashboardFilters(config?.global_filters, context);
  const desktop = desktopColumnFilters(config?.sql_filters).filter((d) => !own.some((f) => sameColumn(f, d)));
  return [...own, ...desktop];
}

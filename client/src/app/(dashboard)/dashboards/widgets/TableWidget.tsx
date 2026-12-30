'use client';

import React, { useLayoutEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';

type WidgetColumn = {
  title?: React.ReactNode;
  dataIndex?: string;
  key?: React.Key;
  align?: 'left' | 'right' | 'center';
  className?: string;
  ellipsis?: boolean;
  sorter?: (a: any, b: any) => number;
  render?: (val: any, record: any, index: number) => React.ReactNode;
};
import { isIdentifierColumn } from '@/utils/identifierColumn';
import { formatTableValue, makeCategoryLabelFormatter } from '../utils/numberFormatter';
import { columnHeaderFromKey } from '@/utils/columnLabels';
import './TableWidget.css';
import { useTranslations } from 'next-intl';
import type { ConditionalFormattingRule } from '../Properties/ConditionalFormattingEditor';
import { getCellStyle, getRowStyle } from './utils/conditionalFormatting';
import { useUiText } from '@/lib/i18n/uiText';

// Below this, a plain scroll is already fine — a measured height

// only earns its complexity (a measured, fixed scroll.y) once a large *unpaginated*
// result set would otherwise mount every row's DOM at once. Paginated tables (the
// default) already cap rendered rows via pageSize and never need this at all.
const VIRTUALIZE_ROW_THRESHOLD = 100;
const FALLBACK_VIRTUAL_HEIGHT = 420;

/** Measures the table's actual rendered height so antd's virtual scroll (which needs a
 * fixed scroll.y, not '100%') tracks the dashboard grid cell instead of a guessed constant. */
function useMeasuredHeight(active: boolean): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);

  useLayoutEffect(() => {
    if (!active) return;
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect?.height;
      if (next) setHeight(Math.floor(next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);

  return [ref, height];
}

interface TableWidgetProps {
  data: {
    x?: any[];
    y?: any[];
    series?: { name: string; data: any[] }[];
    /** The first column's name, when the rows come from the table's own SQL. */
    x_name?: string;
  };
  config: {
    title?: string;
    showPagination?: boolean;
    pageSize?: number;
    bordered?: boolean;
    size?: 'small' | 'middle' | 'large';
    conditionalFormatting?: ConditionalFormattingRule[];
    /** Per-metric value format, keyed by series/field/label name — see WidgetRenderer's buildMetricFormats. */
    metricFormats?: Record<string, 'auto' | 'compact' | 'currency' | 'percent' | 'full'>;
  };
  query?: {
    x?: string;
    yMetric?: string;
    yMetrics?: { field: string; aggregation: string }[];
  };
  crossFilterField?: string;
  activeCrossFilterValues?: string[];
  onCrossFilter?: (value: unknown) => void;
}

const ADDITIVE_AGGREGATIONS = new Set(['sum', 'count', 'none', '']);
const norm = (v: unknown) => String(v ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * Whether a column's rows can be added up for the Total row. Averages, minimums, maximums and
 * distinct counts can't: 0.109 + 0.107 is not an interest rate. The aggregation comes from the
 * chart's metric (matched by field) or, for compiled SQL, from the alias the planner writes
 * (avg_/min_/max_…). Unknown columns keep the sum.
 */
export function isAdditiveColumn(seriesName: string, query?: TableWidgetProps['query']): boolean {
  const key = norm(seriesName);
  const metric = (query?.yMetrics || []).find((m) => {
    const field = norm(m.field);
    return field && (key === field || key.endsWith(field));
  });
  if (metric) return ADDITIVE_AGGREGATIONS.has(String(metric.aggregation || '').toLowerCase());
  return !/^(avg|average|mean|min|max|median|distinct)(_|\s|$)/i.test(String(seriesName).trim());
}

/** Same currency/percent formatting a chart tooltip or Stat KPI would use for this metric,
 * instead of always rendering a plain number regardless of the metric's configured format. */
export function tableValueFormat(
  fieldName: string,
  metricFormats?: TableWidgetProps['config']['metricFormats'],
): 'currency' | 'percent' | 'number' {
  const format = metricFormats?.[fieldName];
  if (format === 'currency') return 'currency';
  if (format === 'percent') return 'percent';
  return 'number';
}

/**
 * A column of names, dates or record numbers: shown as written, never shortened (1.7k) or added up.
 * A table's own SQL can return any columns, not only one category and its measures.
 */
export function isTextColumn(name: string, values: unknown[]): boolean {
  if (isIdentifierColumn(name)) return true;
  return values.some((v) => typeof v === 'boolean' || (typeof v === 'string' && v.trim() !== '' && Number.isNaN(Number(v))));
}

function measureColumnTitle(
  seriesName: string,
  query?: TableWidgetProps['query'],
  widgetTitle?: string,
): string {
  const raw = String(seriesName || '').trim();
  const title = String(widgetTitle || '').trim();
  const looksLikeWidgetTitle =
    Boolean(title) &&
    (raw.toLowerCase() === title.toLowerCase() ||
      /^breakdown\b/i.test(raw) ||
      /\sby\s/i.test(raw));
  if (looksLikeWidgetTitle) {
    const ym = query?.yMetrics?.[0];
    if (ym?.field) {
      const agg = String(ym.aggregation || '').toLowerCase();
      const fieldLabel = columnHeaderFromKey(ym.field);
      if (agg === 'count') return 'Count';
      if (agg === 'avg' || agg === 'average' || agg === 'mean') return `Avg ${fieldLabel}`;
      return fieldLabel;
    }
    if (query?.yMetric) return columnHeaderFromKey(query.yMetric);
    return 'Value';
  }
  return columnHeaderFromKey(raw);
}

/**
 * Renders data in a tabular format with premium aesthetics, including a summary Total row
 */
export const TableWidget: React.FC<TableWidgetProps> = ({
  data,
  config,
  query,
  crossFilterField,
  activeCrossFilterValues = [],
  onCrossFilter,
}) => {
  const uiText = useUiText();
  const t = useTranslations('table_widget');
  const tCommon = useTranslations('common');
  const {
    showPagination = true,
    pageSize = 10,
    bordered = false,
    size = 'small',
    title,
    conditionalFormatting: cfRules = [],
    tableColumnKeys,
    metricFormats,
  } = config as typeof config & { tableColumnKeys?: string[] };

  const columnOrder = Array.isArray(tableColumnKeys) && tableColumnKeys.length > 0 ? tableColumnKeys : null;
  const isColumnVisible = (fieldName: string) => {
    if (!columnOrder) return true;
    return columnOrder.includes(fieldName);
  };

  // Even with pagination controls hidden (showPagination=false), antd still paginates
  // internally at `pageSize` when there are more rows than that (see the `pagination`
  // prop below) — so a large per-page row count, not "pagination is off", is what
  // actually determines how many rows land in the DOM at once. Hooks must run before
  // the early return below.
  const shouldVirtualize = pageSize > VIRTUALIZE_ROW_THRESHOLD;
  const [measuredHeightRef, measuredHeight] = useMeasuredHeight(shouldVirtualize);
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  if (!data || !data.x || (data.x.length === 0 && (!data.series || data.series.length === 0))) {
    return (
      <div className="table-widget-container" style={{ height: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
        <AicserUi>
          <Empty title={t('no_data')} className="py-4" />
        </AicserUi>
      </div>
    );
  }

  // Build columns
  const columns: WidgetColumn[] = [];

  const activeSet = new Set(activeCrossFilterValues.map(String));
  // React renders nothing for true/false, so a yes/no dimension showed as a blank column.
  const dateLabel = makeCategoryLabelFormatter(data.x as unknown[], undefined, { yes: tCommon('yes'), no: tCommon('no') });
  const textCell = (val: unknown, label: (v: unknown) => React.ReactNode): React.ReactNode => {
    if (val === null || val === undefined || val === '') return '—';
    if (typeof val === 'boolean') return val ? t('value_yes') : t('value_no');
    return label(val);
  };
  const categoryCell = (val: unknown) => textCell(val, dateLabel);
  const xField = String(query?.x || 'x');

  type WidgetColumn = {
    key?: string;
    title?: React.ReactNode;
    dataIndex?: string;
    sorter?: (a: any, b: any) => number;
    render?: (val: any, record: any, index: number) => React.ReactNode;
    [extra: string]: any;
  };
  type ColEntry = { fieldName: string; column: WidgetColumn };
  const colEntries: ColEntry[] = [];

  if (isColumnVisible(xField) || isColumnVisible('x')) {
    colEntries.push({
      fieldName: xField,
      column: {
        title: columnHeaderFromKey(query?.x || data.x_name || t('category')),
        dataIndex: 'x',
        key: 'x',
        ellipsis: true,
        className: 'table-cell-category',
        sorter: (a, b) => {
          if (a.key === 'total') return 1;
          if (b.key === 'total') return -1;
          if (typeof a.x === 'number' && typeof b.x === 'number') return a.x - b.x;
          return String(a.x).localeCompare(String(b.x));
        },
        render: (val, record) => {
          const cfStyle = record.key !== 'total' && cfRules.length
            ? getCellStyle(cfRules, 'x', val, record as Record<string, unknown>)
            : {};
          return (
            <span
             
              style={{
                color: cfStyle.color ?? 'var(--ant-color-text)',
                cursor: onCrossFilter && record.key !== 'total' ? 'pointer' : undefined,
                fontWeight: cfStyle.fontWeight ?? (activeSet.has(String(val)) ? 700 : record.key === 'total' ? 700 : 500),
                backgroundColor: cfStyle.backgroundColor,
                padding: cfStyle.backgroundColor ? '2px 6px' : undefined,
                borderRadius: cfStyle.backgroundColor ? 4 : undefined,
              }}
              onClick={
                onCrossFilter && record.key !== 'total'
                  ? (e) => {
                      e.stopPropagation();
                      onCrossFilter(val);
                    }
                  : undefined
              }
            >
              {record.key === 'total' ? val : categoryCell(val)}
            </span>
          );
        },
      },
    });
  }

  // Data mapping & Totals calculation
  const dataSource: any[] = [];
  const rowCount = data.x?.length || 0;
  const totals: any = { key: 'total', x: t('total') };
  let hasNumericalY = false;

  if (data.series && data.series.length > 0) {
    data.series.forEach((s) => {
      if (!isColumnVisible(s.name)) return;
      const cells: unknown[] = Array.isArray(s.data) ? s.data : [];
      const isText = isTextColumn(s.name, cells);
      const textLabel = isText && !isIdentifierColumn(s.name) ? makeCategoryLabelFormatter(cells) : String;
      colEntries.push({
        fieldName: s.name,
        column: {
          title: measureColumnTitle(s.name, query, title),
          dataIndex: s.name,
          key: s.name,
          ellipsis: true,
          align: isText ? 'left' : 'right',
          className: isText ? 'table-cell-category' : 'table-cell-number table-cell-y',
          sorter: (a, b) => {
            if (a.key === 'total') return 1;
            if (b.key === 'total') return -1;
            if (isText) return String(a[s.name] ?? '').localeCompare(String(b[s.name] ?? ''), undefined, { numeric: true });
            return a[s.name] - b[s.name];
          },
          render: (val, record) => {
            const cfStyle = record.key !== 'total' && cfRules.length
              ? getCellStyle(cfRules, s.name, val, record as Record<string, unknown>)
              : {};
            return (
              <span style={{
                color: cfStyle.color ?? (isText || record.key === 'total' ? 'var(--ant-color-text)' : 'var(--ant-color-primary)'),
                fontWeight: cfStyle.fontWeight ?? (record.key === 'total' ? 700 : 500),
                backgroundColor: cfStyle.backgroundColor,
                padding: cfStyle.backgroundColor ? '2px 6px' : undefined,
                borderRadius: cfStyle.backgroundColor ? 4 : undefined,
                display: 'inline-block',
              }}>
                {isText
                  ? record.key === 'total' ? '' : textCell(val, textLabel)
                  : formatTableValue(val, tableValueFormat(s.name, metricFormats))}
              </span>
            );
          },
        },
      });

      // s.data is occasionally not an array (e.g. a live re-fetch on an older saved
      // chart returning a differently-shaped series) — guard defensively rather than
      // crash the whole designer/dashboard on one malformed series.
      const seriesValues = Array.isArray(s.data) ? s.data : [];
      const sum = seriesValues.reduce((acc, curr) => acc + (typeof curr === 'number' ? curr : 0), 0);
      totals[s.name] = !isText && isAdditiveColumn(s.name, query) ? sum : null;
      if (!isText) hasNumericalY = true;
    });

    for (let i = 0; i < rowCount; i++) {
      const row: any = { key: i, x: data.x?.[i] };
      data.series.forEach((s) => {
        if (!isColumnVisible(s.name)) return;
        row[s.name] = Array.isArray(s.data) ? s.data[i] : undefined;
      });
      dataSource.push(row);
    }
  } else if (data.y) {
    const yField = String(query?.yMetric || 'y');
    if (isColumnVisible(yField) || isColumnVisible('y')) {
      colEntries.push({
        fieldName: yField,
        column: {
          title: columnHeaderFromKey(query?.yMetric || t('value')),
          dataIndex: 'y',
          key: 'y',
          ellipsis: true,
          align: 'right',
          className: 'table-cell-number table-cell-y',
          sorter: (a, b) => {
            if (a.key === 'total') return 1;
            if (b.key === 'total') return -1;
            return a.y - b.y;
          },
          render: (val, record) => {
            const cfStyle = record.key !== 'total' && cfRules.length
              ? getCellStyle(cfRules, 'y', val, record as Record<string, unknown>)
              : {};
            return (
              <span style={{
                fontWeight: cfStyle.fontWeight ?? (record.key === 'total' ? 700 : 500),
                color: cfStyle.color,
                backgroundColor: cfStyle.backgroundColor,
                padding: cfStyle.backgroundColor ? '2px 6px' : undefined,
                borderRadius: cfStyle.backgroundColor ? 4 : undefined,
                display: 'inline-block',
              }}>
                {formatTableValue(val, tableValueFormat(yField, metricFormats))}
              </span>
            );
          },
        },
      });
    }

    for (let i = 0; i < rowCount; i++) {
      dataSource.push({
        key: i,
        x: data.x?.[i],
        y: data.y?.[i],
      });
    }

    const sum = (data.y || []).reduce((acc: number, curr: any) => acc + (typeof curr === 'number' ? curr : 0), 0);
    totals.y = isAdditiveColumn(yField, query) ? sum : null;
    hasNumericalY = true;
  }

  const orderedEntries = columnOrder
    ? [...colEntries].sort(
        (a, b) =>
          (columnOrder.indexOf(a.fieldName) === -1 ? 999 : columnOrder.indexOf(a.fieldName)) -
          (columnOrder.indexOf(b.fieldName) === -1 ? 999 : columnOrder.indexOf(b.fieldName)),
      )
    : colEntries;
  orderedEntries.forEach((e) => columns.push(e.column));

  // The Total row is a fixed summary footer (Excel / Power BI tables), not a data row: it isn't
  // paginated, counted in "Showing 1-3 of 3" or scrolled out of view.
  const showTotals = hasNumericalY && rowCount > 0;
  const sorted = sort
    ? [...dataSource].sort((a, b) => {
        const col = columns.find((c) => String(c.key) === sort.key);
        if (!col?.sorter) return 0;
        return (sort.dir === 'asc' ? 1 : -1) * col.sorter(a, b);
      })
    : dataSource;
  const paging = showPagination || sorted.length > pageSize;
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const visible = paging ? sorted.slice((safePage - 1) * pageSize, safePage * pageSize) : sorted;
  const rangeStart = sorted.length ? (safePage - 1) * pageSize + 1 : 0;
  const rangeEnd = Math.min(safePage * pageSize, sorted.length);
  const scrollY = shouldVirtualize ? measuredHeight || FALLBACK_VIRTUAL_HEIGHT : undefined;

  return (
    <AicserUi>
      <div className="table-widget-container ant-spin-nested-loading" ref={shouldVirtualize ? measuredHeightRef : undefined}>
        <div style={{ maxHeight: scrollY, overflow: 'auto' }}>
          <Table className={bordered ? 'border' : undefined} data-size={size}>
            <TableHeader>
              <TableRow>
                {columns.map((col, index) => (
                  <TableHead
                    key={String(col.key ?? index)}
                    className={col.className}
                    style={{ textAlign: col.align }}
                  >
                    {col.sorter ? (
                      <button
                        type="button"
                        className="font-medium"
                        onClick={() =>
                          setSort((prev) =>
                            prev?.key === String(col.key)
                              ? { key: String(col.key), dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                              : { key: String(col.key), dir: 'asc' },
                          )
                        }
                      >
                        {col.title}
                      </button>
                    ) : (
                      col.title
                    )}
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((record, rowIndex) => {
                const rowCfStyle = record.key !== 'total' && cfRules.length
                  ? getRowStyle(cfRules, record as Record<string, unknown>)
                  : {};
                const clickable = Boolean(onCrossFilter && record.key !== 'total');
                const className = record.key === 'total'
                  ? 'table-row-total'
                  : activeSet.has(String(record.x))
                    ? 'table-row-cross-filter-active'
                    : undefined;
                return (
                  <TableRow
                    key={String(record.key ?? rowIndex)}
                    className={className}
                    style={{ cursor: clickable ? 'pointer' : undefined, ...rowCfStyle }}
                    onClick={clickable ? () => onCrossFilter?.(record.x) : undefined}
                  >
                    {columns.map((col, index) => {
                      const value = record[col.dataIndex as string];
                      return (
                        <TableCell key={String(col.key ?? index)} className={col.className} style={{ textAlign: col.align }}>
                          {col.render ? col.render(value, record, rowIndex) : value}
                        </TableCell>
                      );
                    })}
                  </TableRow>
                );
              })}
            </TableBody>
            {showTotals ? (
              <TableFooter>
                <TableRow className="table-row-total">
                  {columns.map((col, index) => {
                    const value = totals[col.dataIndex as string];
                    return (
                      <TableCell key={String(col.key ?? index)} className={col.className} style={{ textAlign: col.align }}>
                        {col.render ? col.render(value, totals, -1) : value}
                      </TableCell>
                    );
                  })}
                </TableRow>
              </TableFooter>
            ) : null}
          </Table>
        </div>
        {showPagination ? (
          <div className="flex items-center justify-end gap-2 px-2 py-1 text-xs text-muted-foreground">
            <span className="mr-auto font-medium">
              {sorted.length > 0 ? t('showing_range', { start: rangeStart, end: rangeEnd, total: sorted.length }) : t('no_records')}
            </span>
            <Button type="button" variant="outline" size="icon-sm" aria-label={uiText("Previous page")} disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>
              <ChevronLeft />
            </Button>
            <span>{safePage} / {pageCount}</span>
            <Button type="button" variant="outline" size="icon-sm" aria-label={uiText("Next page")} disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}>
              <ChevronRight />
            </Button>
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
};

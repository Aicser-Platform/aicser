'use client';

import React, { useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { normalizeToRows } from '../../dashboards/services/exportChartDataService';
import { makeCategoryLabelFormatter } from '../../dashboards/utils/numberFormatter';
import { formatByValueFormat } from '../../dashboards/widgets/WidgetRendererConfig';
import { columnHeaderFromKey } from '@/utils/columnLabels';
import { UiText } from '@/lib/i18n/uiText';

/**
 * The numbers behind the chart, as a plain table (Power BI "show as table", Datawrapper's data
 * step): the chart's own rows, dates and numbers written the way the chart writes them.
 */
/** Exact amounts in a table (charts may abbreviate to 1.2K; a table shouldn't). */
function fullValue(v: unknown, o: Record<string, any>): string {
  const n = Number(v);
  if (!Number.isFinite(n)) return String(v);
  const d = typeof o.valueDecimals === 'number' ? o.valueDecimals : undefined;
  const text = Math.abs(n).toLocaleString(
    undefined,
    d === undefined ? { maximumFractionDigits: 2 } : { minimumFractionDigits: d, maximumFractionDigits: d },
  );
  if (o.valueFormat === 'percent') return formatByValueFormat(n, 'percent', o);
  if (o.valueFormat === 'currency') return `${n < 0 ? '-' : ''}${o.currencySymbol || '$'}${text}`;
  return `${n < 0 ? '-' : ''}${text}`;
}

const PAGE_SIZE = 50;

export function ChartDataTable({ widget }: { widget: any }) {
  const t = useTranslations('dashboards');
  const rows = useMemo(() => normalizeToRows(widget?.chartData, widget), [widget]);
  const keys = rows.length ? Object.keys(rows[0]) : [];
  const options = (widget?.chartOptions || {}) as Record<string, any>;
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  const columns = keys.map((key) => {
    const values = rows.map((r) => r[key]);
    const numeric = values.every((v) => v == null || v === '' || typeof v === 'number');
    const label = numeric ? null : makeCategoryLabelFormatter(values);
    return { key, numeric, label, title: columnHeaderFromKey(key) };
  });

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const col = columns.find((c) => c.key === sort.key);
    const copy = [...rows];
    copy.sort((a, b) => {
      const cmp = col?.numeric
        ? Number(a[sort.key] ?? 0) - Number(b[sort.key] ?? 0)
        : String(a[sort.key] ?? '').localeCompare(String(b[sort.key] ?? ''));
      return sort.dir === 'asc' ? cmp : -cmp;
    });
    return copy;
  }, [rows, sort, columns]);

  if (!rows.length) {
    return <div className="chart-data-table-empty">{t('view_table_empty')}</div>;
  }

  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const safePage = Math.min(page, pageCount);
  const visible = sorted.length > PAGE_SIZE ? sorted.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE) : sorted;

  return (
    <AicserUi>
      <div className="chart-data-table">
        <span className="chart-data-table-count text-muted-foreground">
          {t('data_rows', { count: rows.length })}
        </span>
        <div className="max-h-[calc(100vh-300px)] overflow-auto">
          <Table>
            <TableHeader>
              <TableRow>
                {columns.map((col, i) => (
                  <TableHead key={col.key} className={i === 0 ? 'sticky left-0 bg-background' : undefined}>
                    <button
                      type="button"
                      className={`border-0 bg-transparent p-0 font-medium ${col.numeric ? 'w-full text-right' : 'text-left'}`}
                      onClick={() => setSort((prev) => (
                        prev?.key === col.key
                          ? { key: col.key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
                          : { key: col.key, dir: 'asc' }
                      ))}
                    >
                      {col.title}
                    </button>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((row, index) => (
                <TableRow key={(safePage - 1) * PAGE_SIZE + index}>
                  {columns.map((col, i) => {
                    const v = row[col.key];
                    const text = v == null || v === '' ? '–' : col.numeric ? fullValue(v, options) : col.label!(v);
                    return (
                      <TableCell key={col.key} className={`${col.numeric ? 'text-right' : ''} ${i === 0 ? 'sticky left-0 bg-background' : ''}`}>
                        {text}
                      </TableCell>
                    );
                  })}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
        {sorted.length > PAGE_SIZE ? (
          <div className="mt-2 flex items-center justify-end gap-2 text-sm">
            <Button size="sm" variant="outline" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}><UiText s="Previous" /></Button>
            <span>{safePage} / {pageCount}</span>
            <Button size="sm" variant="outline" disabled={safePage >= pageCount} onClick={() => setPage(safePage + 1)}><UiText s="Next" /></Button>
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
}

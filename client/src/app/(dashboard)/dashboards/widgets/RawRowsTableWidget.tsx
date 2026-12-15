'use client';

import React, { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';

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
import { useTranslations } from 'next-intl';
import { columnHeaderFromKey } from '@/utils/columnLabels';
import { formatTableCellValue } from '@/utils/userFriendlyMessages';
import './TableWidget.css';
import type { ConditionalFormattingRule } from '../Properties/ConditionalFormattingEditor';
import { getCellStyle, getRowStyle } from './utils/conditionalFormatting';
import { useUiText } from '@/lib/i18n/uiText';

export interface RawRowsTableWidgetProps {
  /** Plain rows (e.g. a chat query_result) — not the {x,y,series} shape TableWidget expects. */
  rows: Record<string, unknown>[];
  config?: Record<string, unknown> | null;
  /** Column key (from the flat row shape) that acts as the dashboard cross-filter dimension. */
  crossFilterField?: string;
  activeCrossFilterValues?: string[];
  onCrossFilter?: (value: unknown) => void;
}

/** True when every non-empty value seen for `key` across `rows` is a finite number. */
function isNumericColumn(rows: Record<string, unknown>[], key: string): boolean {
  let sawNumber = false;
  for (const row of rows) {
    const v = row[key];
    if (v === null || v === undefined || v === '') continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) return false;
    sawNumber = true;
  }
  return sawNumber;
}

/**
 * Renders a raw row array (columns inferred from object keys) as a table.
 *
 * TableWidget renders the dashboard's native {x,y,series} aggregation shape,
 * which a chat-originated "table" chart type never has — it's already a flat
 * result set with its own arbitrary columns, not a dimension/metric pivot. This
 * is the dashboard-widget equivalent of the inline table view in ChartMessage.tsx
 * (chat), reusing the same column-labeling/value-formatting helpers so a chart
 * pinned from chat or opened in Chart Designer looks the same as it did in chat.
 *
 * Brought to capability parity with TableWidget: a summary totals row (numeric
 * columns summed), cross-filter click handling, and conditional formatting —
 * translated to the flat-row shape (rules key by literal column name here
 * instead of 'x'/'y'/series name).
 */
export const RawRowsTableWidget: React.FC<RawRowsTableWidgetProps> = ({
  rows,
  config,
  crossFilterField,
  activeCrossFilterValues = [],
  onCrossFilter,
}) => {
  const uiText = useUiText();
  const t = useTranslations('table_widget');
  const {
    bordered = false,
    size = 'small',
    pageSize = 20,
    showPagination = true,
    conditionalFormatting: cfRules = [],
  } = (config || {}) as {
    bordered?: boolean;
    size?: 'small' | 'middle' | 'large';
    pageSize?: number;
    showPagination?: boolean;
    conditionalFormatting?: ConditionalFormattingRule[];
  };

  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  const firstRow = Array.isArray(rows) ? rows.find((row) => row && typeof row === 'object') : undefined;
  if (!Array.isArray(rows) || rows.length === 0 || !firstRow) {
    return (
      <AicserUi>
        <div className="table-widget-container" style={{ height: '100%', display: 'flex', justifyContent: 'center', alignItems: 'center' }}>
          <Empty title={t('no_records')} className="py-4" />
        </div>
      </AicserUi>
    );
  }

  const keys = Object.keys(firstRow);
  const labelKey = keys[0];
  // Reserve the first column as the "label" column (mirrors TableWidget's x/category
  // column) — never summed, even if numeric, so the totals row has somewhere to put its label.
  const numericKeys = keys.filter((k) => k !== labelKey && isNumericColumn(rows, k));

  const activeSet = new Set(activeCrossFilterValues.map(String));
  const canCrossFilter = !!crossFilterField && !!onCrossFilter && keys.includes(crossFilterField);

  const columns: WidgetColumn[] = keys.map((key) => {
    const isLabelCol = key === labelKey;
    const isNumericCol = numericKeys.includes(key);
    const isCrossFilterCol = canCrossFilter && key === crossFilterField;

    return {
      key,
      title: columnHeaderFromKey(key),
      dataIndex: key,
      ellipsis: true,
      align: isNumericCol ? ('right' as const) : undefined,
      className: isNumericCol ? 'table-cell-number' : undefined,
      sorter: (a: any, b: any) => {
        if (a.key === 'total') return 1;
        if (b.key === 'total') return -1;
        const av = a[key];
        const bv = b[key];
        if (typeof av === 'number' && typeof bv === 'number') return av - bv;
        return String(av ?? '').localeCompare(String(bv ?? ''));
      },
      render: (value: unknown, record: any) => {
        const isTotalRow = record.key === 'total';

        if (isTotalRow && isLabelCol) {
          return <span style={{ color: 'var(--ant-color-text)' }}>{t('total')}</span>;
        }

        const cfStyle = !isTotalRow && cfRules.length
          ? getCellStyle(cfRules, key, value, record as Record<string, unknown>)
          : {};
        const display = formatTableCellValue(value);

        if (isNumericCol) {
          return (
            <span
              style={{
                color: cfStyle.color ?? (isTotalRow ? 'var(--ant-color-text)' : 'var(--ant-color-primary)'),
                fontWeight: cfStyle.fontWeight ?? (isTotalRow ? 700 : 500),
                backgroundColor: cfStyle.backgroundColor,
                padding: cfStyle.backgroundColor ? '2px 6px' : undefined,
                borderRadius: cfStyle.backgroundColor ? 4 : undefined,
                display: 'inline-block',
              }}
            >
              {display}
            </span>
          );
        }

        const clickable = isCrossFilterCol && !isTotalRow;
        return (
          <span
            style={{
              color: cfStyle.color ?? 'var(--ant-color-text)',
              cursor: clickable ? 'pointer' : undefined,
              fontWeight: cfStyle.fontWeight ?? (isTotalRow ? 700 : (clickable && activeSet.has(String(value)) ? 700 : 500)),
              backgroundColor: cfStyle.backgroundColor,
              padding: cfStyle.backgroundColor ? '2px 6px' : undefined,
              borderRadius: cfStyle.backgroundColor ? 4 : undefined,
            }}
            onClick={
              clickable
                ? (e) => {
                    e.stopPropagation();
                    onCrossFilter!(value);
                  }
                : undefined
            }
          >
            {display}
          </span>
        );
      },
    };
  });

  const dataSource: any[] = rows.map((row, i) => ({ ...row, key: i }));

  // Totals row — sum numeric columns, matching TableWidget's totals-row behavior.
  if (numericKeys.length > 0) {
    const totals: Record<string, unknown> & { key: string } = { key: 'total' };
    numericKeys.forEach((k) => {
      totals[k] = rows.reduce((acc, r) => acc + (typeof r[k] === 'number' ? (r[k] as number) : 0), 0);
    });
    dataSource.push(totals);
  }

  const bodyRows = dataSource.filter((row) => row.key !== 'total');
  const totalRow = dataSource.find((row) => row.key === 'total');
  const sorted = sort
    ? [...bodyRows].sort((a, b) => {
        const col = columns.find((c) => String(c.key) === sort.key);
        if (!col?.sorter) return 0;
        return (sort.dir === 'asc' ? 1 : -1) * col.sorter!(a, b);
      })
    : bodyRows;
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safePage = Math.min(page, pageCount);
  const visible = showPagination ? sorted.slice((safePage - 1) * pageSize, safePage * pageSize) : sorted;
  const rangeStart = sorted.length ? (safePage - 1) * pageSize + 1 : 0;
  const rangeEnd = Math.min(safePage * pageSize, sorted.length);

  const renderRow = (record: any, rowIndex: number) => {
    const isTotal = record.key === 'total';
    const rowCfStyle = !isTotal && cfRules.length ? getRowStyle(cfRules, record as Record<string, unknown>) : {};
    const clickable = canCrossFilter && !isTotal;
    const className = isTotal
      ? 'table-row-total'
      : canCrossFilter && activeSet.has(String(record[crossFilterField!]))
        ? 'table-row-cross-filter-active'
        : undefined;
    return (
      <TableRow
        key={String(record.key ?? rowIndex)}
        className={className}
        style={{ cursor: clickable ? 'pointer' : undefined, ...rowCfStyle }}
        onClick={clickable ? () => onCrossFilter!(record[crossFilterField!]) : undefined}
      >
        {columns.map((col, index) => {
          const value = record[col.dataIndex as string];
          return (
            <TableCell key={String(col.key ?? index)} className={col.className} style={{ textAlign: col.align }}>
              {col.render ? col.render(value, record, rowIndex) : (value as React.ReactNode)}
            </TableCell>
          );
        })}
      </TableRow>
    );
  };

  return (
    <AicserUi>
      <div className="table-widget-container ant-spin-nested-loading">
        <div className="overflow-auto">
          <Table data-size={size} className={bordered ? 'border' : undefined}>
            <TableHeader>
              <TableRow>
                {columns.map((col, index) => (
                  <TableHead key={String(col.key ?? index)} className={col.className} style={{ textAlign: col.align }}>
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
              {visible.map(renderRow)}
              {totalRow ? renderRow(totalRow, -1) : null}
            </TableBody>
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

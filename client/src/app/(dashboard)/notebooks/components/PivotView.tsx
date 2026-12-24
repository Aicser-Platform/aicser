'use client';

import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ChartSpec } from '@/services/notebookService';
import { pivot, type Pivot } from './chartShape';
import { toCsv } from './CellOutputView';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { UiText } from '@/lib/i18n/uiText';

const num = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const fmt = (v: number | null) => (v == null ? '' : num.format(v));

type Row = { key: string; keys: string[]; cells: Array<number | null>; total: number | null };

/** Header and body rows of a pivot as plain values, for CSV and report exports. */
export function pivotGrid(p: Pivot, totalLabel: string): { columns: string[]; rows: unknown[][] } {
  const measureCount = new Set(p.colKeys.map((c) => c.measure)).size;
  const head = p.colKeys.map((c) => [c.col, measureCount > 1 || !c.col ? c.measure : null].filter(Boolean).join(' · '));
  const hasTotal = p.body.some((r) => r.total != null);
  const columns = [...p.rowHeaders, ...head, ...(hasTotal ? [totalLabel] : [])];
  const rows: unknown[][] = p.body.map((r) => [...r.keys, ...r.cells, ...(hasTotal ? [r.total] : [])]);
  rows.push([...(p.rowHeaders.length ? [totalLabel, ...p.rowHeaders.slice(1).map(() => '')] : []), ...p.totals, ...(hasTotal ? [p.grand] : [])]);
  return { columns, rows };
}

export function PivotView({ spec, columns, rows, fileName }: { spec: ChartSpec; columns: string[]; rows: unknown[][]; fileName: string }) {
  const t = useTranslations('notebooks');
  const [page, setPage] = useState(0);
  const p = useMemo(() => pivot(columns, rows, {
    rows: spec.rows,
    columns: spec.columns,
    values: spec.values,
    filters: spec.filters,
    filterValues: spec.filterValues,
    agg: spec.agg,
    valueAggs: spec.valueAggs,
  }), [columns, rows, spec]);
  const measureCount = new Set(p.colKeys.map((c) => c.measure)).size;
  const hasTotal = p.body.some((r) => r.total != null);
  const data: Row[] = p.body.map((r, i) => ({ key: String(i), ...r }));
  const pageSize = 50;
  const pages = Math.max(1, Math.ceil(data.length / pageSize));
  const safePage = Math.min(page, pages - 1);
  const slice = data.length > pageSize ? data.slice(safePage * pageSize, (safePage + 1) * pageSize) : data;

  const heads: Array<{ key: string; title: string }> = [
    ...p.rowHeaders.map((h, i) => ({ key: `r${i}`, title: h })),
  ];
  p.colKeys.forEach((c, idx) => {
    const title = !c.col ? c.measure : measureCount === 1 ? c.col : `${c.col} · ${c.measure}`;
    heads.push({ key: `c${idx}`, title });
  });
  if (hasTotal) heads.push({ key: 'total', title: t('pivot_total') });

  const downloadCsv = () => {
    const grid = pivotGrid(p, t('pivot_total'));
    const url = URL.createObjectURL(new Blob([`﻿${toCsv(grid.columns, grid.rows)}`], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${fileName || 'pivot'}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };

  return (
    <AicserUi>
      <div className="nb-pivot">
        <Table>
          <TableHeader>
            <TableRow>
              {heads.map((h) => <TableHead key={h.key}>{h.title}</TableHead>)}
            </TableRow>
          </TableHeader>
          <TableBody>
            {slice.map((row) => (
              <TableRow key={row.key}>
                {p.rowHeaders.map((_, i) => <TableCell key={`r${i}`}>{row.keys[i]}</TableCell>)}
                {row.cells.map((v, i) => <TableCell key={`c${i}`} className="text-right">{fmt(v)}</TableCell>)}
                {hasTotal ? <TableCell className="text-right"><strong>{fmt(row.total)}</strong></TableCell> : null}
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow className="nb-pivot__totals">
              {p.rowHeaders.length ? (
                <TableCell colSpan={p.rowHeaders.length}><strong>{t('pivot_total')}</strong></TableCell>
              ) : null}
              {p.totals.map((v, i) => (
                <TableCell key={i} className="text-right"><strong>{fmt(v)}</strong></TableCell>
              ))}
              {hasTotal ? <TableCell className="text-right"><strong>{fmt(p.grand)}</strong></TableCell> : null}
            </TableRow>
          </TableFooter>
        </Table>
        {data.length > pageSize ? (
          <div className="flex items-center justify-end gap-2 px-2 py-1 text-xs text-muted-foreground">
            <Button size="sm" variant="outline" disabled={safePage <= 0} onClick={() => setPage(safePage - 1)}><UiText s="Prev" /></Button>
            <span>{safePage + 1} / {pages}</span>
            <Button size="sm" variant="outline" disabled={safePage >= pages - 1} onClick={() => setPage(safePage + 1)}><UiText s="Next" /></Button>
          </div>
        ) : null}
        <div className="nb-output-footer">
          <span className="nb-output-meta text-sm text-muted-foreground">
            {t('pivot_shape', { rows: p.body.length, cols: p.colKeys.length })}
            {p.truncated ? ` · ${t('pivot_truncated')}` : ''}
          </span>
          <Button size="sm" variant="ghost" onClick={downloadCsv}><Download />{t('download_csv')}</Button>
        </div>
      </div>
    </AicserUi>
  );
}

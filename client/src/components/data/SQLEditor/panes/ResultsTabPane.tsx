'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Table2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AppLoadingIndicator } from '@/components/ui/AppLoadingIndicator';
import { TableRowsSkeleton } from '@/components/ui/TableRowsSkeleton';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import type { ResultColumn } from './generateColumns';

const TABLE_PAGINATION_RESERVE = 0;

export interface ResultsTabPaneProps {
  results: Record<string, unknown>[];
  columns: ResultColumn[];
  isExecuting: boolean;
  loading: boolean;
  executionStatus?: string;
  executionTime?: number | null;
  resultLimitApplied?: boolean;
  rowLimit?: number;
  sqlQuery: string;
  latestSql: string;
  selectedDataSourceId?: string | null;
  currentPage?: number;
  pageSize?: number;
  /** The last run failed (its error shows above the results). */
  failed?: boolean;
}

export function ResultsTabPane({
  results,
  columns,
  isExecuting,
  loading,
  executionStatus,
  currentPage = 1,
  pageSize = 100,
  failed = false,
}: ResultsTabPaneProps) {
  const t = useTranslations('monaco_sql_editor');
  const tableHostRef = useRef<HTMLDivElement>(null);
  const [tableScrollY, setTableScrollY] = useState(240);
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null);

  useEffect(() => {
    const host = tableHostRef.current;
    if (!host) return;

    const updateScroll = () => {
      const next = Math.max(120, host.clientHeight - TABLE_PAGINATION_RESERVE);
      setTableScrollY(next);
    };

    updateScroll();
    const observer = new ResizeObserver(updateScroll);
    observer.observe(host);
    return () => observer.disconnect();
  }, [results.length, isExecuting, loading]);

  const sortedResults = useMemo(() => {
    if (!sort) return results;
    const column = columns.find((col) => col.key === sort.key);
    if (!column?.sorter) return results;
    const copy = [...results];
    copy.sort((a, b) => (sort.dir === 'asc' ? column.sorter!(a, b) : column.sorter!(b, a)));
    return copy;
  }, [results, columns, sort]);

  const paginatedResults = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return sortedResults.slice(start, start + pageSize);
  }, [sortedResults, currentPage, pageSize]);

  return (
    <div className="qe-results-tab-body">
      <div ref={tableHostRef} className="qe-results-table-host data-content">
        {isExecuting || loading ? (
          results && results.length > 0 ? (
            <div className="qe-results-loading qe-results-loading--skeleton">
              <div className="qe-results-loading-status">
                <AppLoadingIndicator variant="minimal" tip={executionStatus || t('executing_query')} />
              </div>
              <TableRowsSkeleton columns={columns.length || 6} rows={8} />
            </div>
          ) : (
            <div className="qe-results-loading qe-results-loading--skeleton">
              <div className="qe-results-loading-status">
                <AppLoadingIndicator variant="minimal" tip={executionStatus || t('executing_query')} />
                <span>{t('please_wait_processing')}</span>
              </div>
              <TableRowsSkeleton columns={6} rows={8} />
            </div>
          )
        ) : results && results.length > 0 ? (
          <AicserUi>
            <div className="qe-results-table min-h-0 flex-1 overflow-auto" style={{ maxHeight: tableScrollY }}>
              <Table>
                <TableHeader>
                  <TableRow>
                    {columns.map((column) => (
                      <TableHead key={column.key} style={{ width: column.width, maxWidth: 240 }}>
                        {column.sorter ? (
                          <button
                            type="button"
                            className="bg-transparent p-0 text-left font-semibold"
                            onClick={() =>
                              setSort((prev) =>
                                prev?.key !== column.key
                                  ? { key: column.key, dir: 'asc' }
                                  : prev.dir === 'asc'
                                    ? { key: column.key, dir: 'desc' }
                                    : null
                              )
                            }
                          >
                            {column.title}
                          </button>
                        ) : (
                          column.title
                        )}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {paginatedResults.map((record, index) => (
                    <TableRow key={`row-${index}`}>
                      {columns.map((column) => {
                        const cell = column.onCell?.(record);
                        const value = record[column.dataIndex];
                        return (
                          <TableCell
                            key={column.key}
                            onClick={cell?.onClick}
                            title={cell?.title}
                            style={cell?.style}
                          >
                            {column.render ? column.render(value, record) : (value as React.ReactNode)}
                          </TableCell>
                        );
                      })}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </AicserUi>
        ) : (
          <div className="qe-results-empty">
            <Table2 className="qe-results-empty-icon" aria-hidden />
            <p className="qe-results-empty-title">{failed ? t('query_did_not_run') : t('no_results_to_display')}</p>
          </div>
        )}
      </div>
    </div>
  );
}

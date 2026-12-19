'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pencil, Play, Trash2, X } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { formatNumber as formatLocaleNumber } from '@/utils/localeFormat';
import { useFriendlyMessage } from '@/utils/friendlyError';

export interface QueryHistoryPaneProps {
  queryHistory: any[];
  historySearch: string;
  historyStatusFilter: string;
  onHistorySearchChange: (value: string) => void;
  onHistoryStatusFilterChange: (value: string) => void;
  onHistoryItemClick: (sql: string) => void;
  onHistoryRerun: (record: any) => void;
  onHistoryRemove: (id: string | number) => Promise<void>;
}

function getEngineIcon(engine: string) {
  switch (engine) {
    case 'duckdb':
      return '🦆';
    case 'cube':
      return '📊';
    case 'spark':
      return '⚡';
    case 'direct_sql':
      return '🗄️';
    case 'pandas':
      return '🐼';
    case 'demo':
      return '🎯';
    case 'error':
      return '❌';
    default:
      return '🔧';
  }
}

export function QueryHistoryPane({
  queryHistory,
  historySearch,
  historyStatusFilter,
  onHistorySearchChange,
  onHistoryStatusFilterChange,
  onHistoryItemClick,
  onHistoryRerun,
  onHistoryRemove,
}: QueryHistoryPaneProps) {
  const friendlyMessage = useFriendlyMessage();
  const t = useTranslations('monaco_sql_editor');
  const tableHostRef = useRef<HTMLDivElement>(null);
  const [tableScrollY, setTableScrollY] = useState(200);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  useEffect(() => {
    const host = tableHostRef.current;
    if (!host) return;

    const updateScroll = () => {
      setTableScrollY(Math.max(120, host.clientHeight - 4));
    };

    updateScroll();
    const observer = new ResizeObserver(updateScroll);
    observer.observe(host);
    return () => observer.disconnect();
  }, [queryHistory.length, historySearch, historyStatusFilter]);

  const filteredHistory = useMemo(() => {
    const search = (historySearch || '').toLowerCase().trim();
    const status = historyStatusFilter;
    return queryHistory.filter((r: any) => {
      if (status !== 'all' && (r.status || r.state) !== status) return false;
      if (!search) return true;
      return (r.sql || '').toLowerCase().includes(search) || (r.error || '').toLowerCase().includes(search);
    });
  }, [historySearch, historyStatusFilter, queryHistory]);

  const pageCount = Math.max(1, Math.ceil(filteredHistory.length / pageSize) || 1);
  const current = Math.min(page, pageCount);
  const rows = filteredHistory.slice((current - 1) * pageSize, current * pageSize);

  return (
    <AicserUi>
      <div className="qe-results-tab-body qe-history-pane">
        <div className="qe-history-filters">
          <div className="relative w-[220px]">
            <Input
              className="pr-8"
              placeholder={t('search_sql_or_error')}
              value={historySearch}
              onChange={(e) => onHistorySearchChange(e.target.value)}
              aria-label={t('search_sql_or_error')}
            />
            {historySearch ? (
              <button type="button" className="absolute top-1/2 right-2 -translate-y-1/2 text-muted-foreground" aria-label={t('search_sql_or_error')} onClick={() => onHistorySearchChange('')}>
                <X className="size-3.5" />
              </button>
            ) : null}
          </div>
          <NativeSelect
            size="sm"
            className="w-[120px]"
            value={historyStatusFilter}
            aria-label={t('col_status')}
            onChange={(e) => onHistoryStatusFilterChange(e.target.value)}
          >
            <NativeSelectOption value="all">{t('filter_all')}</NativeSelectOption>
            <NativeSelectOption value="success">{t('filter_success')}</NativeSelectOption>
            <NativeSelectOption value="error">{t('filter_failed')}</NativeSelectOption>
          </NativeSelect>
        </div>
        <div ref={tableHostRef} className="qe-history-table-host">
          <div className="query-history-table overflow-auto" style={{ maxHeight: tableScrollY }}>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-24">{t('col_status')}</TableHead>
                  <TableHead className="w-[132px]">{t('col_started')}</TableHead>
                  <TableHead className="w-[72px]">{t('col_duration')}</TableHead>
                  <TableHead className="w-16 text-right">{t('col_rows')}</TableHead>
                  <TableHead className="w-[108px]">{t('col_engine')}</TableHead>
                  <TableHead>{t('col_sql_query')}</TableHead>
                  <TableHead className="w-[84px]" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((record: any) => {
                  const key = String(record.id ?? record.history_id ?? record.started ?? record.sql);
                  const state = record.state;
                  return (
                    <TableRow key={key} onClick={() => { if (record.sql) onHistoryItemClick(record.sql); }}>
                      <TableCell>
                        <span className="qe-history-cell inline-flex items-center gap-1.5">
                          <span className={`size-2 rounded-full ${state === 'success' ? 'bg-emerald-500' : state === 'running' ? 'bg-primary' : 'bg-destructive'}`} />
                          {state === 'success' ? t('filter_success') : state === 'running' ? t('executing_query') : t('filter_failed')}
                        </span>
                      </TableCell>
                      <TableCell><span className="qe-history-cell qe-history-mono">{record.started}</span></TableCell>
                      <TableCell><span className="qe-history-cell qe-history-mono">{record.duration}</span></TableCell>
                      <TableCell className="text-right"><span className="qe-history-cell qe-history-mono">{record.rows != null ? formatLocaleNumber(record.rows) : '—'}</span></TableCell>
                      <TableCell><span className="qe-history-cell">{getEngineIcon(record.engine)} {record.engine}</span></TableCell>
                      <TableCell>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <button
                              type="button"
                              className="qe-history-sql-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                onHistoryItemClick(record.sql);
                              }}
                            >
                              {record.sql}
                            </button>
                          </TooltipTrigger>
                          <TooltipContent>{record.sql}</TooltipContent>
                        </Tooltip>
                      </TableCell>
                      <TableCell>
                        <div className="qe-history-actions" onClick={(e) => e.stopPropagation()}>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon-sm" className="icon-only-btn qe-history-action-btn" aria-label={t('tooltip_load_into_editor')} onClick={() => onHistoryItemClick(record.sql)}>
                                <Pencil />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t('tooltip_load_into_editor')}</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button variant="ghost" size="icon-sm" className="icon-only-btn qe-history-action-btn" aria-label={t('tooltip_load_and_run')} onClick={() => onHistoryRerun(record)}>
                                <Play />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t('tooltip_load_and_run')}</TooltipContent>
                          </Tooltip>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                className="icon-only-btn qe-history-action-btn text-destructive"
                                aria-label={t('tooltip_remove_from_history')}
                                onClick={async () => {
                                  const id = record?.id ?? record?.history_id;
                                  if (id == null) return;
                                  try {
                                    await onHistoryRemove(id);
                                    message.success(t('removed_from_history'));
                                  } catch (err: unknown) {
                                    message.error(friendlyMessage(err));
                                  }
                                }}
                              >
                                <Trash2 />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>{t('tooltip_remove_from_history')}</TooltipContent>
                          </Tooltip>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>{t('history_rows_total', { total: filteredHistory.length })}</span>
            <div className="flex items-center gap-2">
              <NativeSelect
                size="sm"
                value={String(pageSize)}
                aria-label={t('history_rows_total', { total: filteredHistory.length })}
                onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }}
              >
                {['25', '50', '100'].map((n) => <NativeSelectOption key={n} value={n}>{n}</NativeSelectOption>)}
              </NativeSelect>
              <Button size="sm" variant="outline" disabled={current <= 1} onClick={() => setPage(current - 1)}>‹</Button>
              <span>{current}/{pageCount}</span>
              <Button size="sm" variant="outline" disabled={current >= pageCount} onClick={() => setPage(current + 1)}>›</Button>
            </div>
          </div>
        </div>
      </div>
    </AicserUi>
  );
}

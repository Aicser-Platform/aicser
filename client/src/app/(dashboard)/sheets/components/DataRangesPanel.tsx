'use client';

import React from 'react';
import { Crosshair, MoreHorizontal, Pencil, RefreshCw, X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import type { DataRange } from '@/services/workbookService';
import { areaRef } from './sheetData';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/aicser-ui/dropdown-menu';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

/**
 * The data in this workbook that came from queries: where it is, where it came from, and how
 * fresh it is — "Live" ranges re-run as the viewer; "Snapshot" ranges keep their values.
 */
export function DataRangesPanel({
  ranges, sheetName, refreshing, readOnly, empty, onClose, onGoTo, onRefresh, onEdit, onUnlink,
}: {
  ranges: DataRange[];
  sheetName: (sheet: number) => string;
  refreshing: Set<string>;
  readOnly: boolean;
  empty: React.ReactNode;
  onClose: () => void;
  onGoTo: (r: DataRange) => void;
  onRefresh: (r: DataRange) => void;
  onEdit: (r: DataRange) => void;
  onUnlink: (r: DataRange, clear: boolean) => void;
}) {
  const t = useTranslations('sheets');
  const format = useFormatter();
  return (
    <AicserUi>
      <aside className="wb-panel" aria-label={t('data_ranges')}>
        <div className="wb-panel__head">
          <span className="font-medium">{t('data_ranges')}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="icon-sm" variant="ghost" aria-label={t('close')} onClick={onClose}><X /></Button>
            </TooltipTrigger>
            <TooltipContent>{t('close')}</TooltipContent>
          </Tooltip>
        </div>
        {!ranges.length ? empty : (
          <div className="wb-panel__list">
            {ranges.map((r) => {
              const live = r.mode === 'live';
              const when = r.refreshed_at ? format.relativeTime(new Date(r.refreshed_at)) : null;
              return (
                <div key={r.id} className="wb-range">
                  <div className="wb-range__top">
                    <button type="button" className="wb-range__name" onClick={() => onGoTo(r)} title={t('range_go')}>
                      {r.name || areaRef(sheetName(r.sheet), r)}
                    </button>
                    <div className="flex items-center">
                      {live && !readOnly ? (
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button size="icon-sm" variant="ghost" disabled={refreshing.has(r.id)} aria-label={t('range_refresh')} onClick={() => onRefresh(r)}>
                              {refreshing.has(r.id) ? <Spinner /> : <RefreshCw />}
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>{t('range_refresh')}</TooltipContent>
                        </Tooltip>
                      ) : null}
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button size="icon-sm" variant="ghost" aria-label={t('range_go')} onClick={() => onGoTo(r)}><Crosshair /></Button>
                        </TooltipTrigger>
                        <TooltipContent>{t('range_go')}</TooltipContent>
                      </Tooltip>
                      {!readOnly ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button size="icon-sm" variant="ghost" aria-label={t('more')}><MoreHorizontal /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {live ? (
                              <DropdownMenuItem onSelect={() => onEdit(r)}><Pencil />{t('range_edit')}</DropdownMenuItem>
                            ) : null}
                            <DropdownMenuItem onSelect={() => onUnlink(r, false)}>{live ? t('range_unlink') : t('range_forget')}</DropdownMenuItem>
                            <DropdownMenuItem variant="destructive" onSelect={() => onUnlink(r, true)}>{t('range_delete')}</DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <Badge variant={live ? 'default' : 'secondary'}>{live ? t('range_live') : t('range_snapshot')}</Badge>
                    <span className="wb-range__meta text-sm text-muted-foreground">{areaRef(sheetName(r.sheet), r)}</span>
                  </div>
                  <p className="wb-range__meta m-0 text-sm text-muted-foreground">
                    {[r.source_name, r.row_count != null ? t('range_rows', { n: r.row_count }) : null, when ? t('range_as_of', { when }) : null]
                      .filter(Boolean).join(' · ')}
                  </p>
                  {r.truncated ? <p className="wb-range__meta m-0 text-sm text-amber-700 dark:text-amber-300">{t('range_truncated_short')}</p> : null}
                  {r.pending ? <p className="wb-range__meta m-0 text-sm text-muted-foreground">{t('range_pending')}</p> : null}
                </div>
              );
            })}
          </div>
        )}
      </aside>
    </AicserUi>
  );
}

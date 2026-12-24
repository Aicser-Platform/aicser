import React from 'react';
import { notify as message } from '@/lib/ui/notify';
import { AicserUiInline } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { columnHeaderFromKey } from '@/utils/columnLabels';
import { formatNumber as formatLocaleNumber } from '@/utils/localeFormat';

type TranslateFn = (key: string, values?: Record<string, string | number>) => string;

export type ResultColumn = {
  title: React.ReactNode;
  dataIndex: string;
  key: string;
  width?: number;
  onCell?: (record: Record<string, unknown>) => {
    onClick?: () => void;
    style?: React.CSSProperties;
    title?: string;
  };
  render?: (value: unknown, record: Record<string, unknown>) => React.ReactNode;
  sorter?: (a: Record<string, unknown>, b: Record<string, unknown>) => number;
};

export function generateColumns(data: Record<string, unknown>[], t: TranslateFn): ResultColumn[] {
  if (!data || data.length === 0) return [];

  const columnKeys = Object.keys(data[0]);

  const copyCell = (value: unknown) => {
    const text = value == null ? '' : String(value);
    void navigator.clipboard.writeText(text).then(() => message.success(t('cell_copied'), 1));
  };

  return columnKeys.map((key) => ({
    title: columnHeaderFromKey(key),
    dataIndex: key,
    key,
    width: 160,
    onCell: (record: Record<string, unknown>) => ({
      onClick: () => copyCell(record[key]),
      style: { cursor: 'copy' },
      title:
        record[key] == null
          ? 'NULL — click to copy'
          : `${String(record[key])} — click to copy`,
    }),
    render: (value: unknown) => {
      if (value === null || value === undefined) {
        return (
          <span className="select-none rounded bg-muted px-1 text-[11px] italic text-muted-foreground">
            NULL
          </span>
        );
      }
      if (typeof value === 'object') {
        const str = JSON.stringify(value);
        return (
          <AicserUiInline>
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="font-mono text-[11px] text-muted-foreground">{'{…}'}</span>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm">
                <pre className="m-0 max-h-48 overflow-auto text-[11px]">{str}</pre>
              </TooltipContent>
            </Tooltip>
          </AicserUiInline>
        );
      }
      if (typeof value === 'number') {
        return <span className="tabular-nums">{formatLocaleNumber(value)}</span>;
      }
      if (typeof value === 'boolean') {
        return <span className="font-mono text-xs">{value ? 'TRUE' : 'FALSE'}</span>;
      }
      if (typeof value === 'string') {
        if (value.length > 60) {
          return (
            <AicserUiInline>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span className="font-mono text-xs">{value.slice(0, 60)}…</span>
                </TooltipTrigger>
                <TooltipContent>{value}</TooltipContent>
              </Tooltip>
            </AicserUiInline>
          );
        }

        const lowerVal = value.toLowerCase().trim();
        const isIdColumn = key.toLowerCase().includes('id');

        if (['active', 'success', 'completed', 'online'].includes(lowerVal)) {
          return (
            <span className="inline-block rounded-full bg-primary/15 px-2.5 py-0.5 text-xs font-medium text-primary">
              {value}
            </span>
          );
        }
        if (['idle', 'pending', 'inactive'].includes(lowerVal)) {
          return (
            <span className="inline-block rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
              {value}
            </span>
          );
        }
        if (['failed', 'error', 'offline'].includes(lowerVal)) {
          return (
            <span className="inline-block rounded-full bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive">
              {value}
            </span>
          );
        }

        if (isIdColumn) {
          return <span className="font-mono font-semibold text-primary">{value}</span>;
        }
      }
      return <span className="text-[13px]">{value as React.ReactNode}</span>;
    },
    sorter: (a: Record<string, unknown>, b: Record<string, unknown>) => {
      const aVal = a[key];
      const bVal = b[key];
      if (aVal == null && bVal == null) return 0;
      if (aVal == null) return -1;
      if (bVal == null) return 1;
      if (typeof aVal === 'number' && typeof bVal === 'number') return aVal - bVal;
      return String(aVal).localeCompare(String(bVal));
    },
  }));
}

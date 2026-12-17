'use client';

/**
 * Shared dashboard picker — server search + infinite scroll.
 * Used by Chat pin, Query Visualize, Chart Designer pin (SSOT).
 *
 * `onChange` still emits the dashboard id string (or null when cleared).
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import {
  dashboardLibraryService,
  type DashboardLibraryFacet,
  type DashboardLibraryItem,
} from '../services/dashboardLibraryService';
import { useProjectStore } from '@/stores/useProjectStore';
import { useUiText } from '@/lib/i18n/uiText';

export type DashboardPickerOption = {
  id: string;
  label: string;
  isFavorite?: boolean;
  chartCount?: number;
};

type Props = {
  value?: string | null;
  onChange: (id: string | null) => void;
  /** Extra option appended (e.g. create-new) */
  extraOptions?: Array<{ value: string; label: string }>;
  placeholder?: string;
  allowClear?: boolean;
  style?: React.CSSProperties;
  disabled?: boolean;
  /** Prefer recent / favorites for pin targets */
  defaultFacet?: DashboardLibraryFacet;
};

export function DashboardLibrarySelect({
  value,
  onChange,
  extraOptions = [],
  placeholder = 'Select dashboard',
  allowClear,
  style,
  disabled,
  defaultFacet = 'recent',
}: Props) {
  const uiText = useUiText();
  const currentProjectId = useProjectStore((s) => s.currentProjectId);
  const [facet, setFacet] = useState<DashboardLibraryFacet>(defaultFacet);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<DashboardLibraryItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [offset, setOffset] = useState(0);
  const [open, setOpen] = useState(false);

  const load = useCallback(
    async (opts: { reset?: boolean; nextOffset?: number; search?: string; nextFacet?: DashboardLibraryFacet } = {}) => {
      setLoading(true);
      try {
        const nextOff = opts.reset ? 0 : (opts.nextOffset ?? 0);
        const result = await dashboardLibraryService.list({
          projectId: currentProjectId,
          q: opts.search ?? q,
          facet: opts.nextFacet ?? facet,
          limit: 40,
          offset: nextOff,
          detail: 'summary',
        });
        setItems((prev) => (opts.reset || nextOff === 0 ? result.dashboards : [...prev, ...result.dashboards]));
        setOffset(result.offset + result.dashboards.length);
        setHasMore(result.hasMore);
        // Auto-select first when empty
        if ((opts.reset || nextOff === 0) && !value && result.dashboards[0]?.id) {
          onChange(String(result.dashboards[0].id));
        }
      } catch (err) {
        console.error('[DashboardLibrarySelect]', err);
        if (opts.reset) setItems([]);
      } finally {
        setLoading(false);
      }
    },
    [currentProjectId, facet, q, value, onChange],
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      void load({ reset: true, search: q });
    }, 250);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentProjectId, facet, q]);

  const options = useMemo(() => {
    const mapped = items.map((d) => ({
      value: String(d.id),
      label: `${d.title || d.name || d.id}${d.isFavorite ? ' ★' : ''}${
        typeof d.chartCount === 'number' ? ` · ${d.chartCount}` : ''
      }`,
    }));
    return [...mapped, ...extraOptions];
  }, [items, extraOptions]);

  const selectedLabel = options.find((o) => o.value === value)?.label;

  return (
    <AicserUi>
      <div className="flex w-full flex-col gap-2" style={style}>
        <Segmented
          size="sm"
          label={placeholder}
          value={facet}
          onChange={setFacet}
          className="w-full [&_button]:flex-1"
          options={[
            { label: 'Recent', value: 'recent' },
            { label: '★', value: 'favorites' },
            { label: 'All', value: 'all' },
          ]}
        />
        <div className="flex items-center gap-1">
          <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="outline"
                disabled={disabled}
                aria-label={placeholder}
                className="min-w-0 flex-1 justify-between font-normal"
              >
                <span className={selectedLabel ? 'truncate' : 'truncate text-muted-foreground'}>
                  {selectedLabel || placeholder}
                </span>
                {loading ? <Spinner className="size-3.5" /> : <ChevronsUpDown className="size-4 text-muted-foreground" />}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] p-2">
              <Input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={placeholder}
                className="h-7"
                aria-label={placeholder}
              />
              <div className="max-h-60 overflow-y-auto">
                {options.length === 0 ? (
                  <p className="m-0 px-1 py-3 text-center text-sm text-muted-foreground">
                    {loading ? 'Loading…' : 'No dashboards'}
                  </p>
                ) : (
                  options.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-muted"
                      onClick={() => {
                        onChange(option.value);
                        setOpen(false);
                      }}
                    >
                      <Check className={`size-3.5 shrink-0 ${option.value === value ? 'opacity-100' : 'opacity-0'}`} />
                      <span className="min-w-0 truncate">{option.label}</span>
                    </button>
                  ))
                )}
              </div>
              {hasMore ? (
                <button
                  type="button"
                  className="w-full px-2 py-2 text-center text-sm hover:bg-muted"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void load({ nextOffset: offset })}
                >
                  {loading ? 'Loading…' : 'Load more'}
                </button>
              ) : null}
            </PopoverContent>
          </Popover>
          {allowClear && value ? (
            <Button variant="ghost" size="icon-sm" aria-label={uiText("Clear")} disabled={disabled} onClick={() => onChange(null)}>
              <X />
            </Button>
          ) : null}
        </div>
      </div>
    </AicserUi>
  );
}

export default DashboardLibrarySelect;

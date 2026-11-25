'use client';

import { useState } from 'react';
import { CalendarDays, X } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Button } from './button';
import { Field, FieldLabel } from './field';
import { Input } from './input';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import {
  detectDatePresetKey,
  presetRangeByKey,
  resolveDatePresets,
  type DatePresetKey,
} from '@/app/(dashboard)/dashboards/utils/dateFilterPresets';
import { cn } from '@/lib/ui/utils';

/** Presets a list of events is filtered by (the dashboards' own names and ranges). */
export const EVENT_PRESETS: DatePresetKey[] = ['today', 'yesterday', 'last7', 'last30', 'thisMonth', 'lastMonth', 'thisYear'];

const localDay = (ymd: string): Date => new Date(`${ymd}T00:00:00`);

/** One control for a date range: a preset, or from and to (YYYY-MM-DD; empty = any time). */
export function DateRange({
  from,
  to,
  onChange,
  presets = EVENT_PRESETS,
  id,
  className,
}: {
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
  presets?: DatePresetKey[];
  id?: string;
  className?: string;
}) {
  const t = useTranslations('common');
  const td = useTranslations('dashboards');
  const format = useFormatter();
  const [open, setOpen] = useState(false);
  const offered = resolveDatePresets(td as never).filter((p) => presets.includes(p.key));
  const active = detectDatePresetKey(from, to);
  const day = (ymd: string) => format.dateTime(localDay(ymd), { day: 'numeric', month: 'short', year: 'numeric' });
  const label = !from && !to
    ? t('date_any')
    : offered.find((p) => p.key === active)?.label
      ?? (from && to ? `${day(from)} – ${day(to)}` : from ? t('date_since', { date: day(from) }) : t('date_until', { date: day(to) }));

  return (
    <div className={cn('flex items-center gap-1', className)}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button id={id} variant="outline" className="justify-start font-normal" aria-label={`${t('dates')}: ${label}`}>
            <CalendarDays />
            <span className="truncate">{label}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto max-w-[calc(100vw-2rem)] p-3">
          <div className="flex flex-col gap-3 sm:flex-row">
            <div className="flex flex-row flex-wrap gap-1 sm:w-36 sm:flex-col" role="group" aria-label={t('dates')}>
              {offered.map((p) => (
                <Button
                  key={p.key}
                  size="sm"
                  variant={active === p.key ? 'secondary' : 'ghost'}
                  className="justify-start"
                  aria-pressed={active === p.key}
                  onClick={() => {
                    const range = presetRangeByKey(p.key);
                    onChange(range.from, range.to);
                    setOpen(false);
                  }}
                >
                  {p.label}
                </Button>
              ))}
            </div>
            <div className="flex flex-col gap-2 sm:border-l sm:pl-3">
              <Field>
                <FieldLabel htmlFor={`${id ?? 'range'}-from`}>{t('date_from')}</FieldLabel>
                <Input id={`${id ?? 'range'}-from`} type="date" max={to || undefined} value={from} onChange={(e) => onChange(e.target.value, to)} />
              </Field>
              <Field>
                <FieldLabel htmlFor={`${id ?? 'range'}-to`}>{t('date_to')}</FieldLabel>
                <Input id={`${id ?? 'range'}-to`} type="date" min={from || undefined} value={to} onChange={(e) => onChange(from, e.target.value)} />
              </Field>
            </div>
          </div>
        </PopoverContent>
      </Popover>
      {from || to ? (
        <Button variant="ghost" size="icon-sm" aria-label={t('date_clear')} onClick={() => onChange('', '')}><X /></Button>
      ) : null}
    </div>
  );
}

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { useFormatter, useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Input } from '@/components/aicser-ui/input';
import { MultiSelect } from '@/components/aicser-ui/multi-select';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Switch } from '@/components/aicser-ui/switch';
import { fetchApi } from '@/utils/api';
import { ALL_DAYS, WEEKDAYS, browserZone, dayNames, sameDays, switchKind, timeZones, type RuleKind, type ScheduleRule } from '@/lib/schedule/rule';

type Preview = {
  ok: boolean; problem?: string | null; upcoming: string[]; runs_per_month: number; minutes_per_month?: number | null;
};

const ZONES = timeZones().map((z) => ({ value: z, label: z.replace(/_/g, ' ') }));

/**
 * When something runs, the same everywhere: every N minutes or hours (with a window), days of the week, days of the
 * month, once, or cron. Below it, the next runs, how many a month and the compute that takes.
 * `null` means "only when someone starts it" and is offered with `allowManual`.
 */
export function SchedulePicker({
  value, onChange, kind, subjectId, allowManual = false, allowOnce = false, disabled = false,
}: {
  value: ScheduleRule | null;
  onChange: (rule: ScheduleRule | null) => void;
  /** agent | workflow | notebook | workbook | pipeline: what runs, for the plan check and the estimate. */
  kind: string;
  subjectId?: string;
  allowManual?: boolean;
  allowOnce?: boolean;
  disabled?: boolean;
}) {
  const t = useTranslations('schedule_picker');
  const locale = useLocale();
  const format = useFormatter();
  const [preview, setPreview] = useState<Preview | null>(null);
  const seq = useRef(0);
  const key = value ? JSON.stringify(value) : '';

  useEffect(() => {
    const mine = ++seq.current;
    if (!key) return;
    const timer = window.setTimeout(() => {
      fetchApi<Preview>('/api/workspace/schedules/preview', {
        method: 'POST', body: JSON.stringify({ rule: JSON.parse(key), kind, subject_id: subjectId ?? null }),
      }).then((p) => { if (seq.current === mine) setPreview(p); })
        .catch(() => { if (seq.current === mine) setPreview(null); });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [key, kind, subjectId]);

  const rule = value;
  const set = (patch: Partial<ScheduleRule>) => { if (rule) onChange({ ...rule, ...patch }); };
  const kinds: RuleKind[] = ['minutes', 'hours', 'day', 'month', ...(allowOnce || rule?.every === 'once' ? ['once' as const] : []), 'cron'];
  const names = dayNames(locale, 'short');
  const longNames = dayNames(locale, 'long');
  const days = rule?.days ?? [...ALL_DAYS];
  const setDays = (next: number[]) => {
    if (!rule || !next.length) return; // a schedule needs at least one day
    const sorted = [...next].sort((a, b) => a - b);
    const { days: _drop, ...rest } = rule;
    onChange(sorted.length === 7 ? rest : { ...rest, days: sorted });
  };
  const times = rule?.times?.length ? rule.times : ['08:00'];
  const hasDays = rule && (rule.every === 'minutes' || rule.every === 'hours' || rule.every === 'day');

  return (
    <AicserUi>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <NativeSelect
            className="w-52"
            aria-label={t('repeats')}
            disabled={disabled}
            value={rule ? rule.every : 'manual'}
            onChange={(e) => {
              const next = e.target.value;
              onChange(next === 'manual' ? null : switchKind(rule ?? { every: 'day', tz: browserZone() }, next as RuleKind));
            }}
          >
            {allowManual || !rule ? <NativeSelectOption value="manual">{t('manual')}</NativeSelectOption> : null}
            {kinds.map((k) => <NativeSelectOption key={k} value={k}>{t(`kind_${k}`)}</NativeSelectOption>)}
          </NativeSelect>

          {rule?.every === 'minutes' || rule?.every === 'hours' ? (
            <NumberInput
              className="w-48"
              min={1}
              max={rule.every === 'minutes' ? 720 : 24}
              disabled={disabled}
              value={rule.interval ?? null}
              onChange={(v) => set({ interval: v ?? undefined })}
              prefix={t('every')}
              suffix={rule.every === 'minutes' ? t('minutes') : t('hours')}
              aria-label={t('every')}
            />
          ) : null}
          {rule?.every === 'hours' ? (
            <NumberInput className="w-48" min={0} max={59} disabled={disabled} value={rule.minute ?? 0}
              onChange={(v) => set({ minute: v ?? 0 })} prefix={t('at_minute')} aria-label={t('at_minute')} />
          ) : null}
          {rule?.every === 'month' ? (
            <MultiSelect
              className="w-52"
              aria-label={t('kind_month')}
              disabled={disabled}
              value={(rule.month_days ?? [1]).map(String)}
              onChange={(v) => { if (v.length) set({ month_days: v.map(Number) }); }}
              options={[...Array.from({ length: 31 }, (_, i) => ({ value: String(i + 1), label: t('day_n', { n: i + 1 }) })), { value: '-1', label: t('last_day') }]}
              placeholder={t('kind_month')}
              summary={(n) => t('n_days', { n })}
            />
          ) : null}
          {rule?.every === 'cron' ? (
            <Input className="w-52 font-mono" disabled={disabled} maxLength={120} value={rule.cron ?? ''} placeholder="0 8 * * 1-5"
              onChange={(e) => set({ cron: e.target.value })} aria-label={t('kind_cron')} />
          ) : null}
          {rule?.every === 'once' ? (
            <Input className="w-56" type="datetime-local" step={300} disabled={disabled} value={rule.at ?? ''}
              onChange={(e) => set({ at: e.target.value })} aria-label={t('kind_once')} />
          ) : null}
          {rule?.every === 'day' || rule?.every === 'month' ? (
            <>
              {times.map((time, i) => (
                <span key={i} className="flex items-center">
                  <Input className="w-34" type="time" step={300} disabled={disabled} value={time} aria-label={t('time')}
                    onChange={(e) => { if (e.target.value) set({ times: times.map((x, j) => (j === i ? e.target.value : x)) }); }} />
                  {times.length > 1 && !disabled ? (
                    <Button variant="ghost" size="icon-sm" aria-label={t('remove_time')} onClick={() => set({ times: times.filter((_, j) => j !== i) })}><X /></Button>
                  ) : null}
                </span>
              ))}
              {times.length < 12 && !disabled ? (
                <Button variant="ghost" size="sm" onClick={() => set({ times: [...times, '12:00'] })}><Plus />{t('add_time')}</Button>
              ) : null}
            </>
          ) : null}
        </div>

        {hasDays ? (
          <div className="flex flex-wrap items-center gap-1" role="group" aria-label={t('days')}>
            {ALL_DAYS.map((d) => {
              const on = days.includes(d);
              return (
                <Button key={d} size="sm" variant={on ? 'secondary' : 'outline'} aria-pressed={on} aria-label={longNames[d]} disabled={disabled}
                  onClick={() => setDays(on ? days.filter((x) => x !== d) : [...days, d])}>{names[d]}</Button>
              );
            })}
            {!disabled ? (
              <Button size="sm" variant="ghost" onClick={() => setDays(sameDays(days, WEEKDAYS) ? [...ALL_DAYS] : [...WEEKDAYS])}>
                {sameDays(days, WEEKDAYS) ? t('every_day') : t('weekdays')}
              </Button>
            ) : null}
          </div>
        ) : null}

        {rule?.every === 'minutes' || rule?.every === 'hours' ? (
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={!!rule.between} disabled={disabled} onCheckedChange={(on) => set({ between: on ? ['08:00', '18:00'] : undefined })} />
              {t('only_between')}
            </label>
            {rule.between ? (
              <>
                <Input className="w-34" type="time" disabled={disabled} value={rule.between[0]} aria-label={t('from')}
                  onChange={(e) => { if (e.target.value) set({ between: [e.target.value, rule.between![1]] }); }} />
                <span>–</span>
                <Input className="w-34" type="time" disabled={disabled} value={rule.between[1]} aria-label={t('to')}
                  onChange={(e) => { if (e.target.value) set({ between: [rule.between![0], e.target.value] }); }} />
              </>
            ) : null}
          </div>
        ) : null}

        {rule ? (
          <Combobox className="w-56" options={ZONES} value={rule.tz ?? 'UTC'} onChange={(tz) => set({ tz })} disabled={disabled} aria-label={t('time_zone')} />
        ) : null}

        {rule && preview ? (
          preview.problem ? <p className="m-0 text-sm text-destructive" role="alert">{preview.problem}</p> : (
            <p className="m-0 text-sm text-muted-foreground">
              {preview.upcoming.length ? t('next_runs', {
                when: preview.upcoming.slice(0, 3).map((d) => format.dateTime(new Date(d), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: rule.tz })).join(' · '),
              }) : t('no_runs')}
              {rule.every !== 'once' ? ` · ${t('runs_month', { n: preview.runs_per_month })}` : ''}
              {preview.minutes_per_month != null ? ` · ${t('minutes_month', { n: Math.max(1, Math.round(preview.minutes_per_month)) })}` : ''}
            </p>
          )
        ) : null}
      </div>
    </AicserUi>
  );
}

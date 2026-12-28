import type { DashboardFilter } from '@/types/dashboard';
import { detectDatePresetKey, resolveDatePresets } from './dateFilterPresets';
import { getDateRangeValue, getSingleDateValue, type RuntimeFilter } from './filterOperators';

type Option = { label: string; value: string };

/** The values picked in a dropdown or multi-select filter. */
export function pickedValues(filter: DashboardFilter, runtimeFilters: RuntimeFilter[]): string[] {
  const match = runtimeFilters.find((f) => f.field === filter.field && (f.operator === '=' || f.operator === 'in'));
  if (match?.value == null || match.value === '') return [];
  if (Array.isArray(match.value)) return match.value.map(String);
  return match.operator === 'in'
    ? String(match.value)
        .split(',')
        .map((v) => v.trim())
    : [String(match.value)];
}

/** A handful of years reads best side by side. */
export function isYearList(options: Option[]): boolean {
  return options.length > 0 && options.length <= 6 && options.every((o) => /^(19|20)\d{2}$/.test(o.value));
}

/** The years between a date column's first and last value, when there are few enough to list. */
export function yearsCovered(min: unknown, max: unknown): string[] {
  const year = (v: unknown) => Number(/^(\d{4})-\d{2}/.exec(String(v ?? ''))?.[1]);
  const [first, last] = [year(min), year(max)];
  if (!(first <= last) || last - first > 5) return [];
  return Array.from({ length: last - first + 1 }, (_, i) => String(first + i));
}

/** The year a date range is exactly, if it is one. */
export function wholeYear(from: string | null, to: string | null): string | null {
  const year = /^(\d{4})-01-01/.exec(from ?? '')?.[1];
  return year && to?.startsWith(`${year}-12-31`) ? year : null;
}

/** What a filter is set to, in a few words; empty when it lets everything through. */
export function filterSummary(
  filter: DashboardFilter,
  runtimeFilters: RuntimeFilter[],
  options: Option[],
  t: (key: string) => string
): string {
  const own = runtimeFilters.filter((f) => f.field === filter.field);
  if (!own.length) return '';
  if (filter.type === 'dateRange') {
    const [from, to] = getDateRangeValue(filter.field, own);
    const year = wholeYear(from, to);
    if (year) return year;
    const preset = detectDatePresetKey(from, to);
    const named = preset && preset !== 'custom' ? resolveDatePresets(t).find((p) => p.key === preset) : undefined;
    if (named) return named.label;
    return from && to ? `${from} – ${to}` : from ? `≥ ${from}` : to ? `≤ ${to}` : '';
  }
  if (filter.type === 'date') return getSingleDateValue(filter.field, own) ?? '';
  if (filter.type === 'slider') {
    const at = (op: string) => own.find((f) => f.operator === op)?.value;
    const show = (v: unknown) => Number(v).toLocaleString();
    const [lo, hi] = [at('>='), at('<=')];
    return lo != null && hi != null
      ? `${show(lo)} – ${show(hi)}`
      : lo != null
        ? `≥ ${show(lo)}`
        : hi != null
          ? `≤ ${show(hi)}`
          : '';
  }
  if (filter.type === 'search') return String(own[0].value ?? '').replace(/^%|%$/g, '');
  const values = pickedValues(filter, own);
  if (!values.length) return '';
  const first = options.find((o) => o.value === values[0])?.label ?? values[0];
  return values.length > 1 ? `${first} +${values.length - 1}` : first;
}

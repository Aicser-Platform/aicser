/**
 * Schedule rules: one shape for every scheduled thing (assistants, workflows, notebooks, sheets, pipelines),
 * the same as the server's src/shared/schedule_math.py.
 *
 *   { every: 'minutes', interval: 15, between: ['08:00', '18:00'], days: [0,1,2,3,4], tz }
 *   { every: 'hours', interval: 2, minute: 30, between?, days? }
 *   { every: 'day', times: ['08:00', '17:30'], days?: [0, 2, 4] }    Monday = 0 … Sunday = 6; no days = every day
 *   { every: 'month', month_days: [1, 15, -1], times: ['06:00'] }     -1 = the last day of the month
 *   { every: 'cron', cron: '0 6 * * 1-5' }
 *   { every: 'once', at: '2026-12-24T09:00' }
 */
export type RuleKind = 'minutes' | 'hours' | 'day' | 'month' | 'cron' | 'once';

export type ScheduleRule = {
  every: RuleKind;
  tz?: string;
  interval?: number;
  minute?: number;
  between?: [string, string];
  days?: number[];
  times?: string[];
  month_days?: number[];
  cron?: string;
  at?: string;
};

export const WEEKDAYS = [0, 1, 2, 3, 4] as const;
export const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6] as const;

export function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

export function timeZones(): string[] {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return ['UTC'];
  }
}

const pad = (n: number) => String(n).padStart(2, '0');

/** What an older frequency/hour/minute schedule means, so the picker can edit it. */
export function ruleFromLegacy(s: {
  frequency?: string | null; hour?: number | null; minute?: number | null; weekday?: number | null;
  month_day?: number | null; timezone?: string | null;
}): ScheduleRule {
  const at = `${pad(s.hour ?? 7)}:${pad(s.minute ?? 0)}`;
  const tz = s.timezone || browserZone();
  switch (s.frequency) {
    case 'hourly': return { every: 'hours', interval: 1, minute: s.minute ?? 0, tz };
    case 'weekdays': return { every: 'day', times: [at], days: [...WEEKDAYS], tz };
    case 'weekly': return { every: 'day', times: [at], days: [(s.weekday ?? 0) % 7], tz };
    case 'monthly': return { every: 'month', times: [at], month_days: [Math.max(1, Math.min(s.month_day ?? 1, 28))], tz };
    default: return { every: 'day', times: [at], tz };
  }
}

/** The old fields closest to a rule, for APIs and lists that still read them. */
export function legacyFromRule(rule: ScheduleRule): { frequency: string; hour: number; minute: number; weekday: number; month_day: number; timezone: string } {
  const [h, m] = (rule.times?.[0] || '07:00').split(':').map(Number);
  const base = { hour: h || 0, minute: m || 0, weekday: rule.days?.[0] ?? 0, month_day: Math.max(1, Math.min(rule.month_days?.find((d) => d > 0) ?? 1, 28)), timezone: rule.tz || 'UTC' };
  if (rule.every === 'minutes' || rule.every === 'hours') return { ...base, frequency: 'hourly', minute: rule.minute ?? 0 };
  if (rule.every === 'month') return { ...base, frequency: 'monthly' };
  if (rule.every === 'day' && sameDays(rule.days, WEEKDAYS)) return { ...base, frequency: 'weekdays' };
  if (rule.every === 'day' && rule.days?.length === 1) return { ...base, frequency: 'weekly' };
  return { ...base, frequency: 'daily' };
}

export function sameDays(a: readonly number[] | undefined, b: readonly number[]): boolean {
  return !!a && a.length === b.length && b.every((d) => a.includes(d));
}

/** A starting rule for each kind, keeping the zone and times the person already chose. */
export function switchKind(rule: ScheduleRule, kind: RuleKind): ScheduleRule {
  const tz = rule.tz || browserZone();
  const times = rule.times?.length ? rule.times : ['08:00'];
  switch (kind) {
    case 'minutes': return { every: 'minutes', interval: 15, tz, ...(rule.days ? { days: rule.days } : {}) };
    case 'hours': return { every: 'hours', interval: 1, minute: 0, tz, ...(rule.days ? { days: rule.days } : {}) };
    case 'day': return { every: 'day', times, tz, ...(rule.days ? { days: rule.days } : {}) };
    case 'month': return { every: 'month', times, month_days: [1], tz };
    case 'cron': return { every: 'cron', cron: '0 8 * * 1-5', tz };
    case 'once': {
      const d = new Date(Date.now() + 3600_000);
      return { every: 'once', at: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`, tz };
    }
  }
}

type T = (key: string, values?: Record<string, string | number>) => string;

/** Day names in the person's language, Monday first. */
export function dayNames(locale: string, style: 'short' | 'long' = 'short'): string[] {
  // 2024-01-01 was a Monday.
  return ALL_DAYS.map((d) => new Intl.DateTimeFormat(locale, { weekday: style, timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, 1 + d))));
}

function daysText(days: number[] | undefined, t: T, locale: string): string {
  if (!days || days.length === 7) return t('every_day');
  if (sameDays(days, WEEKDAYS)) return t('weekdays');
  if (sameDays(days, [5, 6])) return t('weekends');
  const names = dayNames(locale);
  return days.map((d) => names[d]).join(', ');
}

/** One line a person reads in lists: "Every 15 minutes, 08:00–18:00, Mon–Fri". Uses the schedule_picker messages. */
export function describeRule(rule: ScheduleRule | null | undefined, t: T, locale: string): string {
  if (!rule) return t('manual');
  const zone = rule.tz && rule.tz !== browserZone() ? ` (${rule.tz.replace(/_/g, ' ')})` : '';
  const between = rule.between ? `, ${rule.between[0]}–${rule.between[1]}` : '';
  switch (rule.every) {
    case 'minutes':
      return `${t('desc_minutes', { n: rule.interval ?? 15 })}${between}, ${daysText(rule.days, t, locale)}${zone}`;
    case 'hours':
      return `${t('desc_hours', { n: rule.interval ?? 1, minute: pad(rule.minute ?? 0) })}${between}, ${daysText(rule.days, t, locale)}${zone}`;
    case 'day':
      return `${daysText(rule.days, t, locale)} ${t('at_times', { times: (rule.times || []).join(', ') })}${zone}`;
    case 'month': {
      const days = (rule.month_days || [1]).map((d) => (d === -1 ? t('last_day') : String(d))).join(', ');
      return `${t('desc_month', { days })} ${t('at_times', { times: (rule.times || []).join(', ') })}${zone}`;
    }
    case 'cron':
      return `${t('desc_cron', { cron: rule.cron || '' })}${zone}`;
    case 'once':
      return t('desc_once', { when: (rule.at || '').replace('T', ' ') }) + zone;
  }
}

/** An older pipeline cron (UTC) as an editable rule; the common presets become plain choices. */
export function ruleFromCron(cron: string | null | undefined): ScheduleRule | null {
  const expr = (cron || '').trim();
  if (!expr) return null;
  const tz = 'UTC';
  const n = /^\*(?:\/(\d+))? \* \* \* \*$/.exec(expr);
  if (n && 60 % Number(n[1] ?? 1) === 0) return { every: 'minutes', interval: Number(n[1] ?? 1), tz };
  const hourly = /^(\d+) \* \* \* \*$/.exec(expr);
  if (hourly) return { every: 'hours', interval: 1, minute: Number(hourly[1]), tz };
  const daily = /^(\d+) (\d+) \* \* (\*|[0-6])$/.exec(expr);
  if (daily) {
    const times = [`${pad(Number(daily[2]))}:${pad(Number(daily[1]))}`];
    return daily[3] === '*' ? { every: 'day', times, tz } : { every: 'day', times, days: [(Number(daily[3]) + 6) % 7], tz };
  }
  return { every: 'cron', cron: expr, tz };
}

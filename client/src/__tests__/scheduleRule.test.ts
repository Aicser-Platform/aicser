import { describe, expect, it } from 'vitest';
import { describeRule, legacyFromRule, ruleFromCron, ruleFromLegacy, switchKind } from '@/lib/schedule/rule';

const t = (key: string, v?: Record<string, string | number>) => (v ? `${key}(${Object.values(v).join(',')})` : key);

describe('schedule rules', () => {
  it('reads the old pipeline crons as plain choices', () => {
    expect(ruleFromCron('*/15 * * * *')).toEqual({ every: 'minutes', interval: 15, tz: 'UTC' });
    expect(ruleFromCron('0 0 * * *')).toEqual({ every: 'day', times: ['00:00'], tz: 'UTC' });
    expect(ruleFromCron('0 0 * * 0')).toEqual({ every: 'day', times: ['00:00'], days: [6], tz: 'UTC' });
    expect(ruleFromCron('0 6 1 * *')?.every).toBe('cron');
    expect(ruleFromCron('*/7 * * * *')?.every).toBe('cron');
    expect(ruleFromCron(null)).toBeNull();
  });
  it('keeps older schedules the same through a round trip', () => {
    for (const frequency of ['hourly', 'daily', 'weekdays', 'weekly', 'monthly']) {
      const s = { frequency, hour: 9, minute: 30, weekday: 2, month_day: 5, timezone: 'Asia/Bangkok' };
      expect(legacyFromRule(ruleFromLegacy(s)).frequency).toBe(frequency);
    }
  });
  it('keeps the zone when the kind changes', () => {
    expect(switchKind({ every: 'day', times: ['07:00'], tz: 'Asia/Tokyo' }, 'month')).toEqual({ every: 'month', times: ['07:00'], month_days: [1], tz: 'Asia/Tokyo' });
  });
  it('says what it does, or that it is manual', () => {
    expect(describeRule(null, t, 'en')).toBe('manual');
    expect(describeRule({ every: 'day', times: ['08:00'], days: [0, 1, 2, 3, 4] }, t, 'en')).toBe('weekdays at_times(08:00)');
  });
});

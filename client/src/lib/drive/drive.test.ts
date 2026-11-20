import { describe, expect, it } from 'vitest';
import { relativeTime } from '@/components/drive/format';
import { definition, safeName } from './downloads';
import { CATEGORIES, KINDS } from './kinds';

describe('drive', () => {
  it('names downloads so every operating system accepts them', () => {
    expect(safeName('Q3: plan / draft?', 'docx')).toBe('Q3- plan - draft-.docx');
    expect(safeName('  ', 'sql')).toBe('Untitled.sql');
    expect(safeName('report. ', 'xlsx')).toBe('report.xlsx');
  });

  it('leaves bookkeeping and anything secret out of a definition', () => {
    expect(definition({ id: 1, is_owner: true, config: { api_token: 'x', title: 'A' }, channels: [{ url: 'h' }] })).toEqual({
      id: 1,
      config: { title: 'A' },
    });
  });

  it('every kind is in exactly one category and has a download', () => {
    const listed = CATEGORIES.flatMap((c) => c.kinds);
    expect(new Set(listed).size).toBe(listed.length);
    expect(listed.sort()).toEqual(Object.keys(KINDS).sort());
    for (const k of listed) expect(KINDS[k].formats.length).toBeGreaterThan(0);
  });

  it('says when something was touched in plain words', () => {
    const now = Date.parse('2026-11-20T12:00:00Z');
    expect(relativeTime('2026-11-20T11:59:50Z', now)).toMatch(/now/);
    expect(relativeTime('2026-11-20T09:00:00', now)).toMatch(/3 hours ago/);
    expect(relativeTime('2025-01-03T00:00:00Z', now)).toMatch(/2025/);
    expect(relativeTime(null, now)).toBe('');
  });
});

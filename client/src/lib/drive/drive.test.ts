import { describe, expect, it } from 'vitest';
import { relativeTime } from '@/components/drive/format';
import { buildAskSelectedPrompt, shareKindForDriveFile } from '@/components/drive/QuickLookModal';
import type { DriveFile } from './api';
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

  it('builds single-file and multi-file Ask AI prompts cleanly', () => {
    const f1 = { id: '1', type: 'doc', name: 'Q4 Board Memo', open_url: '/docs/1' } as DriveFile;
    const f2 = { id: '2', type: 'dashboard', name: 'Revenue KPIs', open_url: '/dashboards/2' } as DriveFile;
    expect(buildAskSelectedPrompt([f1])).toContain('"Q4 Board Memo"');
    const multi = buildAskSelectedPrompt([f1, f2]);
    expect(multi).toContain('2 files');
    expect(multi).toContain('"Q4 Board Memo"');
    expect(multi).toContain('"Revenue KPIs"');
  });

  it('maps shareable Drive file kinds to universal ShareLink kinds', () => {
    expect(shareKindForDriveFile({ id: '1', type: 'doc', name: 'A', open_url: '/docs/1' } as DriveFile)).toBe('doc');
    expect(shareKindForDriveFile({ id: '2', type: 'slides', name: 'B', open_url: '/slides/2' } as DriveFile)).toBe('slides');
    expect(shareKindForDriveFile({ id: '3', type: 'dashboard', name: 'C', open_url: '/dashboards/3' } as DriveFile)).toBe('dashboard');
    expect(shareKindForDriveFile({ id: '4', type: 'query', name: 'D', open_url: '/query-editor' } as DriveFile)).toBeNull();
  });
});

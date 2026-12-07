import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/docs/model', () => ({ documentStore: {} }));
vi.mock('@/lib/slides/model', () => ({ presentationStore: {} }));
vi.mock('@/services/workbookService', () => ({ workbookService: {} }));

import { switchList } from '../FileSwitcher';

const items = [
  { id: 'a', title: 'Budget 2027', updated: '2026-12-01T10:00:00Z' },
  { id: 'b', title: 'Cash flow', updated: '2026-12-06T10:00:00Z' },
  { id: 'c', title: 'Budget draft', updated: null },
];

describe('switchList', () => {
  it('puts the most recently changed first', () => {
    expect(switchList(items, '').map((i) => i.id)).toEqual(['b', 'a', 'c']);
  });
  it('keeps titles that contain every search word', () => {
    expect(switchList(items, 'budget 2027').map((i) => i.id)).toEqual(['a']);
    expect(switchList(items, 'BUDGET').map((i) => i.id)).toEqual(['a', 'c']);
  });
  it('stops at the limit', () => {
    expect(switchList(items, '', 2)).toHaveLength(2);
  });
});

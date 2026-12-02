import { describe, expect, it } from 'vitest';
import { moveTo } from '../DashboardPagesPanel';
import { summarizePages } from '../pageContents';
import type { WidgetInstance } from '../../../stores/dashboardStoreTypes';

describe('dashboard pages', () => {
  it('drops a dragged page into the place of the one it lands on', () => {
    expect(moveTo(['a', 'b', 'c', 'd'], 'a', 'c')).toEqual(['b', 'c', 'a', 'd']);
    expect(moveTo(['a', 'b', 'c', 'd'], 'd', 'b')).toEqual(['a', 'd', 'b', 'c']);
    expect(moveTo(['a', 'b'], 'a', 'a')).toEqual(['a', 'b']);
  });

  it('draws each page from its own widgets, unassigned ones on the start page', () => {
    const pages = [{ id: 'p1', name: 'Overview' }, { id: 'p2', name: 'Regions' }];
    const widgets = [
      { id: 'k', title: 'Revenue', chartType: 'stat' },
      { id: 'c', title: 'By month', chartType: 'line' },
      { id: 'f', title: 'Year', chartType: 'filter' },
      { id: 'r', title: 'By region', chartType: 'bar' },
    ] as WidgetInstance[];
    const layout = [
      { i: 'k', x: 0, y: 0, w: 3, h: 2 },
      { i: 'c', x: 3, y: 0, w: 9, h: 6, pageId: 'p1' },
      { i: 'f', x: 0, y: 2, w: 3, h: 1, pageId: 'p1' },
      { i: 'r', x: 0, y: 0, w: 12, h: 30, pageId: 'p2' },
    ];
    const [one, two] = summarizePages(pages, widgets, layout, 'p1');
    expect(one.blocks.map((b) => `${b.id}:${b.kind}`)).toEqual(['k:kpi', 'c:chart', 'f:control']);
    expect(one.titles).toEqual(['Revenue', 'By month']); // filters aren't part of the story
    expect(two.blocks.map((b) => b.id)).toEqual(['r']);
    expect(two.rows).toBe(30);
  });
});

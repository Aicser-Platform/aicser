import { describe, expect, it } from 'vitest';
import { filterSlash } from './SlideMenus';

describe('slide slash menu', () => {
  it('offers the blocks, and narrows as the person types', () => {
    expect(filterSlash('').map((item) => item.id)).toEqual(['text', 'title', 'bullet', 'numbered', 'quote', 'math']);
    expect(filterSlash('eq').map((item) => item.id)).toEqual(['math']);
    expect(filterSlash('num').map((item) => item.id)).toEqual(['numbered']);
    expect(filterSlash('zzz')).toEqual([]);
  });
});

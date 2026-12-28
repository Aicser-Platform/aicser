// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { canSort, evenColumns, sortKey, sortRows, tableAt, tableToText } from './tableTools';

const cell = (text: string, type = 'tableCell', attrs = {}) => ({ type, attrs, content: [{ type: 'paragraph', ...(text ? { content: [{ type: 'text', text }] } : {}) }] });
const open: Editor[] = [];
// An editor left open runs a timer after the test's page is gone.
afterEach(() => open.splice(0).forEach((e) => e.destroy()));
const make = (rows: string[][], attrs = {}) => {
  const e = new Editor({
    extensions: documentExtensions(),
    content: { type: 'doc', content: [{ type: 'table', content: rows.map((r, i) => ({ type: 'tableRow', content: r.map((t) => cell(t, i ? 'tableCell' : 'tableHeader', attrs)) })) }, { type: 'paragraph' }] },
  });
  open.push(e);
  return e;
};
const at = (e: Editor, text: string) => {
  let pos = 0;
  e.state.doc.descendants((n, p) => { if (n.isText && n.text === text) pos = p + 1; });
  e.commands.setTextSelection(pos);
};
const column = (e: Editor, i: number) => (e.getJSON().content![0]!.content ?? []).map((r) => r.content![i]!.content![0]!.content?.[0]?.text ?? '');

describe('the table the cursor is in', () => {
  it('is sorted by its column below the header, numbers as numbers, empty last', () => {
    const e = make([['Name', 'Amount'], ['b', '$1,200'], ['a', '90'], ['c', ''], ['d', '(5)']]);
    at(e, '90');
    expect(tableAt(e)).toMatchObject({ row: 2, column: 1 });
    sortRows(e, 1);
    expect(column(e, 1)).toEqual(['Amount', '(5)', '90', '$1,200', '']);
    at(e, '90');
    sortRows(e, -1);
    expect(column(e, 0)).toEqual(['Name', 'b', 'a', 'd', 'c']);
  });
  it('is not sorted when cells are merged', () => {
    const e = make([['Name', 'Amount'], ['b', '2'], ['a', '1']], { colspan: 2 });
    at(e, 'b');
    expect(canSort(e)).toBe(false);
    expect(sortRows(e, 1)).toBe(false);
  });
  it('gets even columns, and becomes text', () => {
    const e = make([['Name', 'Amount'], ['b', '2']], { colwidth: [120] });
    at(e, 'b');
    evenColumns(e);
    expect(JSON.stringify(e.getJSON())).not.toContain('120');
    at(e, 'b');
    tableToText(e);
    expect(e.getText()).toContain('Name\tAmount');
    expect(e.getJSON().content!.some((n) => n.type === 'table')).toBe(false);
  });
  it('reads keys as people mean them', () => {
    expect(sortKey('៛ 4,000')).toBe(4000);
    expect(sortKey('12%')).toBe(12);
    expect(sortKey('Alpha')).toBe('alpha');
    expect(sortKey('2026-01-02')).toBe(Date.parse('2026-01-02'));
  });
});

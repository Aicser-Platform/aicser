import { describe, expect, it } from 'vitest';
import { withValue, type Control } from '../CellControls';
import { openCall } from '../pythonCompletion';
import { readCode } from '../SessionPanels';
import { mergeFiles } from '../../hooks/useNotebookFiles';

const control = (id: string, over: Partial<Control> = {}): Control => ({ id, kind: 'slider', label: id, disabled: false, value: 1, ...over });

describe('the call the cursor is in', () => {
  it('names the function and the argument', () => {
    expect(openCall('pd.read_csv(')).toEqual({ name: 'pd.read_csv', argument: 0 });
    expect(openCall('f(1, g(2, 3), ')).toEqual({ name: 'f', argument: 2 });
    expect(openCall('f([1, 2, ')).toEqual({ name: 'f', argument: 0 });
  });
  it('ignores quotes and comments, and code outside any call', () => {
    expect(openCall('print("a, (b", ')).toEqual({ name: 'print', argument: 1 });
    expect(openCall('# f(\nx = 1')).toBeNull();
    expect(openCall('f(1)')).toBeNull();
  });
});

describe('notebook files', () => {
  it('marks what Python made or changed as not kept', () => {
    const rows = mergeFiles(
      [{ name: 'a.csv', size: 10 }, { name: 'b.csv', size: 20 }],
      [{ name: 'a.csv', size: 10, changed: 5 }, { name: 'b.csv', size: 25, changed: 9 }, { name: 'out.png', size: 3, changed: 8 }],
      new Map([['a.csv', 5], ['b.csv', 5]]),
    );
    expect(rows.map((r) => [r.name, r.kept, r.unsaved])).toEqual([['a.csv', true, false], ['b.csv', true, true], ['out.png', false, true]]);
  });
  it('opens each kind of file', () => {
    expect(readCode('Sales.CSV')).toBe('pd.read_csv("Sales.CSV")');
    expect(readCode('a.xlsx')).toBe('pd.read_excel("a.xlsx")');
    expect(readCode('notes.bin')).toBe('open("notes.bin").read()');
  });
});

it('changes one control, also inside a box', () => {
  const box = control('box', { kind: 'column', children: [control('a'), control('b')] });
  expect(withValue(box, 'b', 7).children!.map((c) => c.value)).toEqual([1, 7]);
});

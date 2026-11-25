import { describe, expect, it } from 'vitest';
import { diffLines } from './textDiff';

const show = (rows: ReturnType<typeof diffLines>) => rows.map((r) => r.map((p) => ({ same: '', added: '+', removed: '-' })[p.kind] + p.text).join('|'));

describe('what changed', () => {
  it('is shown by word within a line, and by line where lines came or went', () => {
    expect(show(diffLines('# A\nThe price is ten.\nEnd', '# A\nThe price is twelve.\nNew\nEnd'))).toEqual(['# A', 'The price is |-ten.|+twelve.', '+New', 'End']);
    expect(show(diffLines('a\nb', 'a'))).toEqual(['a', '-b']);
    expect(show(diffLines('same', 'same'))).toEqual(['same']);
    expect(show(diffLines('', 'x'))).toEqual(['+x']);
  });
});

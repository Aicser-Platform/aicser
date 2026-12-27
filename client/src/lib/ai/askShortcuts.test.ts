import { describe, expect, it } from 'vitest';
import { composingKey, rankShortcuts, savedShortcuts, shortcutName, usedNow } from './askShortcuts';

const items = ['/report', '/dashboard', '/deck', '/doc', '/research'].map((label) => ({ id: label.slice(1), label }));
const ids = (q: string, recent: string[] = []) =>
  rankShortcuts(items, q, (i) => i.label, (i) => i.id, recent).map((i) => i.id);

describe('rankShortcuts', () => {
  it('start, then inside, then letters in order', () => {
    expect(ids('d')).toEqual(['dashboard', 'deck', 'doc']);
    expect(ids('rch')).toEqual(['research']);
    expect(ids('zzz')).toEqual([]);
  });
  it('puts the recently used first among equal fits', () => {
    expect(ids('', ['doc']).slice(0, 2)).toEqual(['doc', 'report']);
    expect(usedNow(['a', 'b'], 'b')).toEqual(['b', 'a']);
  });
});

describe('saved prompts', () => {
  it('get names from their titles, in any script, never hiding a taken one', () => {
    expect(shortcutName('របាយការណ៍ ប្រចាំខែ')).toBe('របាយការណ៍-ប្រចាំខែ');
    const out = savedShortcuts(
      [
        { id: '1', title: 'Report', text: 'Board pack', tag: 'report' },
        { id: '2', title: 'Churn check', text: 'Who stopped buying?' },
        { id: '3', title: 'Empty', text: ' ' },
      ],
      ['report'],
    );
    expect(out.map((s) => s.name)).toEqual(['report-2', 'churn-check']);
    expect(out[0]).toMatchObject({ mode: 'executive_report', starts: 'Board pack ' });
    expect(out[1].mode).toBeNull();
  });
});

it('knows an input-method key', () => {
  expect(composingKey({ nativeEvent: { isComposing: true } })).toBe(true);
  expect(composingKey({ keyCode: 229 })).toBe(true);
  expect(composingKey({ nativeEvent: { isComposing: false }, keyCode: 13 })).toBe(false);
});

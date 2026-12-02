import { Editor } from '@tiptap/core';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { Search, searchState } from './search';

let editor: Editor | null = null;
beforeAll(() => {
  // jsdom has no layout: scrolling a match into view needs these to exist.
  const rect = { x: 0, y: 0, top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0, toJSON: () => ({}) };
  for (const proto of [Range.prototype, Element.prototype] as unknown as Record<string, unknown>[]) {
    proto.getClientRects ??= () => [];
    proto.getBoundingClientRect ??= () => rect;
  }
});
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.replaceChildren();
});

const open = (html: string) => {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: [...documentExtensions({ placeholder: false }), Search], content: html });
  return editor;
};

describe('find and replace', () => {
  it('finds across formatting, steps through matches and wraps', () => {
    const e = open('<p>Studio <strong>stud</strong>y and STUDIO</p><p>studio</p>');
    e.commands.setSearch({ query: 'studio' });
    expect(searchState(e.state).matches).toHaveLength(3);
    e.commands.setSearch({ caseSensitive: true });
    expect(searchState(e.state).matches).toHaveLength(1);
    e.commands.setSearch({ caseSensitive: false, wholeWord: true, query: 'stud' });
    expect(searchState(e.state).matches).toHaveLength(0);
    e.commands.setSearch({ wholeWord: false });
    const n = searchState(e.state).matches.length;
    for (let i = 0; i < n; i++) e.commands.findNext();
    expect(searchState(e.state).current).toBeGreaterThanOrEqual(0);
    e.commands.findPrevious();
    expect(e.state.doc.textBetween(e.state.selection.from, e.state.selection.to).toLowerCase()).toBe('stud');
  });

  it('replaces all in one undo step, with regex groups', () => {
    const e = open('<p>2026-11-20 and 2025-01-02</p>');
    e.commands.setSearch({ query: '(\\d{4})-(\\d{2})-(\\d{2})', regex: true });
    expect(searchState(e.state).matches).toHaveLength(2);
    e.commands.replaceAll('$3/$2/$1');
    expect(e.getText()).toBe('20/11/2026 and 02/01/2025');
    e.commands.undo();
    expect(e.getText()).toBe('2026-11-20 and 2025-01-02');
  });

  it('reports an invalid pattern instead of throwing', () => {
    const e = open('<p>a(b</p>');
    e.commands.setSearch({ query: '(', regex: true });
    expect(searchState(e.state).error).toBeTruthy();
    e.commands.setSearch({ regex: false });
    expect(searchState(e.state).matches).toHaveLength(1);
  });

  it('replaces the current match and keeps going', () => {
    const e = open('<p>cat cat cat</p>');
    e.commands.setSearch({ query: 'cat' });
    e.commands.replaceCurrent('dog');
    expect(e.getText()).toBe('dog cat cat');
    expect(searchState(e.state).matches).toHaveLength(2);
  });
});

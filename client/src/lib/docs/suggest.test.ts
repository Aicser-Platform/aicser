// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import * as Y from 'yjs';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { acceptAll, acceptSuggestion, hasSuggestions, isSuggesting, rejectAll, rejectSuggestion, setSuggesting, Suggesting, suggestionBy, suggestionsIn } from './suggest';

const p = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const make = (...content: object[]) => new Editor({ extensions: [...documentExtensions(), Suggesting.configure({ who: () => 'Dara ស' })], content: { type: 'doc', content } });

describe('suggesting', () => {
  it('marks what is typed and deleted instead of changing the text, and says who', () => {
    const e = make(p('The price is ten.'));
    setSuggesting(e, true);
    expect(isSuggesting(e)).toBe(true);
    e.commands.deleteRange({ from: 14, to: 17 });
    e.commands.insertContentAt(17, 'twelve');
    const list = suggestionsIn(e.state.doc);
    expect(list.map((s) => s.added).join('')).toBe('twelve');
    expect(list.map((s) => s.removed).join('')).toBe('ten');
    expect(list[0].name).toBe('Dara ស');
    expect(Date.now() - list[0].at).toBeLessThan(60_000);
    expect(hasSuggestions(e.getJSON())).toBe(true);
    acceptAll(e);
    expect(e.getText()).toBe('The price is twelve.');
    expect(hasSuggestions(e.getJSON())).toBe(false);
  });
  it('are taken back when rejected, one or all', () => {
    const e = make(p('Alpha'), p('Beta'));
    setSuggesting(e, true);
    e.commands.insertContentAt(6, ' one');
    e.commands.deleteRange({ from: 12, to: 16 });
    const [first] = suggestionsIn(e.state.doc);
    expect(first.added).toBe(' one');
    rejectSuggestion(e, first.id);
    expect(e.getText()).toContain('Alpha');
    expect(e.getText()).not.toContain('one');
    rejectAll(e);
    expect(e.getText().replace(/\s+/g, ' ')).toBe('Alpha Beta');
  });
  it('keep editing as usual when off, and one can be accepted alone', () => {
    const e = make(p('Alpha'));
    e.commands.insertContentAt(6, '!');
    expect(suggestionsIn(e.state.doc)).toEqual([]);
    setSuggesting(e, true);
    e.commands.insertContentAt(7, ' Beta');
    acceptSuggestion(e, suggestionsIn(e.state.doc)[0].id);
    expect(e.getText()).toBe('Alpha! Beta');
  });
  it('survive Enter, tables and lists without an error', () => {
    const e = make(
      { type: 'bulletList', content: [{ type: 'listItem', content: [p('one')] }] },
      { type: 'table', content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [p('a')] }, { type: 'tableCell', content: [p('b')] }] }] },
      p('end'),
    );
    setSuggesting(e, true);
    e.commands.setTextSelection(6);
    e.commands.splitListItem('listItem');
    e.commands.insertContent('two');
    expect(suggestionsIn(e.state.doc).some((s) => s.added.includes('two'))).toBe(true);
    const at = e.state.doc.content.size - 1;
    e.commands.setTextSelection(at);
    e.commands.splitBlock();
    e.commands.insertContent('new line');
    acceptAll(e);
    expect(e.getText()).toContain('new line');
    expect(hasSuggestions(e.getJSON())).toBe(false);
  });
  it('travel with the text when edited together, and others’ changes are not mine to mark', () => {
    const a = new Y.Doc();
    const b = new Y.Doc();
    a.on('update', (u: Uint8Array) => Y.applyUpdate(b, u, 'remote'));
    b.on('update', (u: Uint8Array) => Y.applyUpdate(a, u, 'remote'));
    const ext = (d: Y.Doc, who: string) => [...documentExtensions({ collaborative: true }), Collaboration.configure({ document: d, field: 'body' }), Suggesting.configure({ who: () => who })];
    const ea = new Editor({ extensions: ext(a, 'A') });
    const eb = new Editor({ extensions: ext(b, 'B') });
    ea.commands.setContent({ type: 'doc', content: [p('Shared text')] });
    expect(eb.getText()).toContain('Shared text');
    setSuggesting(eb, true);
    ea.commands.insertContentAt(1, 'X');
    expect(suggestionsIn(eb.state.doc)).toEqual([]);
    eb.commands.insertContentAt(2, 'Y');
    expect(suggestionsIn(ea.state.doc).map((s) => [s.added, s.name])).toEqual([['Y', 'B']]);
    acceptAll(ea);
    expect(eb.getText()).toContain('XYShared');
  });
  it('read a broken id as nobody', () => {
    expect(suggestionBy('%E0%A4%A|zz|x')).toEqual({ name: '', at: 0 });
  });
});

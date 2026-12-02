import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { readJson, rebase, reuse, writeJson } from '../json';

const opts = { textKeys: new Set(['text', 'source']), listKeys: new Set(['slides', 'cells']) };

/** Two people's copies of one document, kept in step. */
function pair() {
  const a = new Y.Doc();
  const b = new Y.Doc();
  a.on('update', (u: Uint8Array, origin: unknown) => origin !== 'sync' && Y.applyUpdate(b, u, 'sync'));
  b.on('update', (u: Uint8Array, origin: unknown) => origin !== 'sync' && Y.applyUpdate(a, u, 'sync'));
  return [a.getMap('value'), b.getMap('value')] as const;
}

describe('live JSON', () => {
  it('round-trips and keeps order, empty lists included', () => {
    const [a] = pair();
    const value = { title: 'Deck', slides: [{ id: 's1', text: 'Hello', n: 1 }, { id: 's2', text: 'World', n: 2 }], meta: { x: [1, 2] }, cells: [] };
    a.doc!.transact(() => writeJson(a, value, opts));
    expect(readJson(a)).toEqual(value);
  });

  it('two people typing in the same text and changing different things both land', () => {
    const [a, b] = pair();
    a.doc!.transact(() => writeJson(a, { slides: [{ id: 's1', text: 'Sales grew', color: 'red' }, { id: 's2', text: 'Next' }] }, opts));
    // Offline at the same time: a edits text and adds a slide; b edits the same text and a colour.
    const a2 = new Y.Doc();
    Y.applyUpdate(a2, Y.encodeStateAsUpdate(a.doc!));
    const b2 = new Y.Doc();
    Y.applyUpdate(b2, Y.encodeStateAsUpdate(b.doc!));
    const ma = a2.getMap('value');
    const mb = b2.getMap('value');
    a2.transact(() => writeJson(ma, { slides: [{ id: 's1', text: 'Sales grew 12%', color: 'red' }, { id: 's2', text: 'Next' }, { id: 's3', text: 'New' }] }, opts));
    b2.transact(() => writeJson(mb, { slides: [{ id: 's1', text: 'Q3 Sales grew', color: 'blue' }, { id: 's2', text: 'Next' }] }, opts));
    Y.applyUpdate(a2, Y.encodeStateAsUpdate(b2));
    Y.applyUpdate(b2, Y.encodeStateAsUpdate(a2));
    expect(readJson(ma)).toEqual(readJson(mb));
    expect(readJson(ma)).toEqual({ slides: [{ id: 's1', text: 'Q3 Sales grew 12%', color: 'blue' }, { id: 's2', text: 'Next' }, { id: 's3', text: 'New' }] });
  });

  it('moving and removing things by id', () => {
    const [a, b] = pair();
    a.doc!.transact(() => writeJson(a, { cells: [{ id: '1' }, { id: '2' }, { id: '3' }] }, opts));
    b.doc!.transact(() => writeJson(b, { cells: [{ id: '3' }, { id: '1' }] }, opts));
    expect(readJson(a)).toEqual({ cells: [{ id: '3' }, { id: '1' }] });
  });

  it('reuse keeps unchanged parts as the same objects', () => {
    const prev = { slides: [{ id: 'a', x: 1 }, { id: 'b', x: 2 }] };
    const next = reuse(prev, { slides: [{ id: 'a', x: 1 }, { id: 'b', x: 3 }] });
    expect(next.slides[0]).toBe(prev.slides[0]);
    expect(next.slides[1]).not.toBe(prev.slides[1]);
    expect(reuse(prev, JSON.parse(JSON.stringify(prev)))).toBe(prev);
  });

  it('rebase puts a saved change from outside on top of what was typed since', () => {
    const base = { title: 'T', cells: [{ id: '1', source: 'a' }, { id: '2', source: 'b' }] };
    const theirs = { title: 'T2', cells: [{ id: '1', source: 'a' }, { id: '2', source: 'B' }] };
    const mine = { title: 'T', cells: [{ id: '1', source: 'a!' }, { id: '2', source: 'b' }, { id: '3', source: 'c' }] };
    expect(rebase(base, theirs, mine)).toEqual({ title: 'T2', cells: [{ id: '1', source: 'a!' }, { id: '2', source: 'B' }, { id: '3', source: 'c' }] });
  });
});

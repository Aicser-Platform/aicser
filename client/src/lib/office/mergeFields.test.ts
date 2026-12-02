import { describe, expect, it } from 'vitest';
import { textElement } from '@/lib/slides/model';
import { deckVariables, docVariables, fillDoc, matchColumns, nameFor, readTable, showText, shownDeck, valuesOf } from './mergeFields';

describe('filling from a list', () => {
  it('reads what Sheets, Excel and CSV files give', () => {
    expect(readTable('Client\tAmount\nACME\t1,200\n\n')).toEqual({ columns: ['Client', 'Amount'], rows: [['ACME', '1,200']] });
    expect(readTable('﻿Name,Note\r\n"Dara, Ltd","said ""yes""\nand more"\r\n')).toEqual({ columns: ['Name', 'Note'], rows: [['Dara, Ltd', 'said "yes"\nand more']] });
    expect(readTable('a;b\n1;2,5').rows).toEqual([['1', '2,5']]);
    expect(readTable('  ')).toEqual({ columns: [], rows: [] });
  });
  it('matches columns to variables by name', () => {
    const m = matchColumns(['Client name', 'Valid until', 'Other'], ['client_name', 'until', 'x']);
    expect(m).toEqual({ 'Client name': 0, 'Valid until': 1, Other: -1 });
    expect(valuesOf(['ACME', '2026'], m)).toEqual({ 'Client name': 'ACME', 'Valid until': '2026' });
    expect(nameFor('Offer for {Client name}', { 'Client name': 'ACME' }, 1)).toBe('Offer for ACME');
    expect(nameFor('{Missing}', {}, 3)).toBe('Copy 3');
  });
  it('fills a document, each copy signed in its own places', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'smartField', attrs: { kind: 'variable', label: 'Client', value: '' } }, { type: 'smartField', attrs: { kind: 'signature', id: 'sig-000001', label: 'x' } }] }] };
    expect(docVariables(doc)).toEqual(['Client']);
    const out = fillDoc(doc, { Client: 'ACME' }, () => 'sig-new001');
    expect(out.content![0].content!.map((n) => n.attrs!.value ?? n.attrs!.id)).toEqual(['ACME', 'sig-new001']);
    expect(doc.content[0].content[1].attrs.id).toBe('sig-000001');
  });
  it('shows a deck with its values, and leaves what is not given yet', () => {
    const el = textElement({ x: 0, y: 0, w: 9, h: 9, text: 'For {{ Client }}: {{Price}} ({{slide}}/{{slides}})' });
    const body = { themeId: 'office', variables: { Client: 'ACME' }, slides: [{ id: 's', layout: 'blank' as const, transition: { effect: 'none' as const, durationMs: 600 }, section: null, hidden: false, background: null, elements: [el], notes: '' }] };
    expect(deckVariables(body)).toEqual(['Client', 'Price']);
    expect(shownDeck(body).slides[0].elements[0].text).toBe('For ACME: {{Price}} (1/1)');
    expect(showText('no fields', {})).toBe('no fields');
  });
});

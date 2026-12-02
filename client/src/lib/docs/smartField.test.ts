// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { addSignaturePlace, fieldsOf, fieldText, insertField, setVariable, withFieldText } from './smartField';
import { DOC_TEMPLATES } from './templates';

const make = (content: object) => new Editor({ extensions: documentExtensions(), content });
const variable = (label: string, value = '') => ({ type: 'smartField', attrs: { kind: 'variable', label, value } });
const seal = { field_id: 'sig-000001', mark_image: 'data:image/png;base64,AAAA', signer_name: 'Dara', created_at: '2026-11-25T00:00:00Z' };

describe('fields in a document', () => {
  it('change everywhere a value is used, in one step', () => {
    const e = make({ type: 'doc', content: [{ type: 'paragraph', content: [variable('Client'), { type: 'text', text: ' and ' }, variable('Client'), variable('Date', 'x')] }] });
    setVariable(e, 'Client', 'ACME');
    expect(fieldsOf(e, 'variable').map((f) => f.value)).toEqual(['ACME', 'ACME', 'x']);
    expect(e.getText()).toContain('ACME and ACME');
    e.commands.undo();
    expect(fieldsOf(e, 'variable').map((f) => f.value)).toEqual(['', '', 'x']);
  });
  it('survive copying as HTML', () => {
    const e = make({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'smartField', attrs: { kind: 'signature', id: 'sig-000001', label: 'Director', mark: 'stamp' } }] }] });
    const again = make(e.getHTML() as unknown as object);
    expect(fieldsOf(again, 'signature')[0]).toMatchObject({ id: 'sig-000001', label: 'Director', mark: 'stamp' });
  });
  it('give a document without a place to sign one at its end', () => {
    const e = make({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hi' }] }] });
    insertField(e, { kind: 'date', value: '2026-11-25' });
    const id = addSignaturePlace(e, '', 'sign');
    expect(fieldsOf(e, 'signature').map((f) => f.id)).toEqual([id]);
    expect(id).toMatch(/^[A-Za-z0-9-]{6,64}$/);
  });
  it('become words in Word, and the mark where someone signed', () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [variable('Client', 'ACME'), { type: 'smartField', attrs: { kind: 'signature', id: 'sig-000001', label: 'Director', mark: 'sign' } }] }] };
    const open = withFieldText(doc, []).content![0].content!;
    expect(open[0]).toEqual({ type: 'text', text: 'ACME' });
    expect(open[1].text).toMatch(/^Director: _+$/);
    const signed = withFieldText(doc, [seal]).content![0].content!;
    expect(signed[1]).toMatchObject({ type: 'image', attrs: { src: seal.mark_image } });
    expect(signed[2].text).toContain('Dara');
  });
  it('say what they hold in plain text', () => {
    expect(fieldText({ kind: 'person', label: 'Dara' })).toBe('@Dara');
    expect(fieldText({ kind: 'variable', label: 'Client', value: '' })).toBe('Client');
  });
  it('are in the business templates, each place to sign its own', () => {
    for (const key of ['proposal', 'contract', 'agreement']) {
      const t = DOC_TEMPLATES.find((x) => x.key === key);
      if (!t) continue;
      const e = make(t.make().body.content);
      expect(fieldsOf(e, 'variable').length).toBeGreaterThan(0);
      const ids = fieldsOf(e, 'signature').map((f) => f.id);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });
});

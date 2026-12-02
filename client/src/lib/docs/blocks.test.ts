import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.replaceChildren();
});

const open = (html = '<p></p>') => {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: documentExtensions({ placeholder: false }), content: html });
  return editor;
};

describe('document blocks', () => {
  it('inserts a callout, a toggle and two columns', () => {
    const e = open();
    e.chain().focus().insertCallout({ emoji: '📌', tone: 'warning' }).run();
    e.chain().focus('end').insertToggle().run();
    e.chain().focus('end').insertColumns().run();
    const types = (e.getJSON().content ?? []).map((n) => n.type);
    expect(types).toContain('callout');
    expect(types).toContain('toggle');
    expect(types).toContain('columns');
    const callout = (e.getJSON().content ?? []).find((n) => n.type === 'callout');
    expect(callout?.attrs).toMatchObject({ emoji: '📌', tone: 'warning' });
    expect(document.querySelector('aside[data-callout]')?.getAttribute('data-tone')).toBe('warning');
    expect(document.querySelector('.doc-columns')?.children.length).toBe(2);
  });

  it('folds a toggle from its marker', () => {
    const e = open();
    e.chain().focus().insertToggle().run();
    const marker = document.querySelector<HTMLButtonElement>('.doc-toggle__marker');
    expect(marker?.getAttribute('aria-expanded')).toBe('true');
    marker?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(document.querySelector('.doc-toggle')?.getAttribute('data-open')).toBe('false');
  });
});

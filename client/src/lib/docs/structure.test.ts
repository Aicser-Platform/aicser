import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { headingsOf, headingsOfJson } from './structure';

let editor: Editor | null = null;
afterEach(() => {
  editor?.destroy();
  editor = null;
  document.body.replaceChildren();
});

const open = (html: string) => {
  const element = document.createElement('div');
  document.body.append(element);
  editor = new Editor({ element, extensions: documentExtensions({ placeholder: false }), content: html });
  return editor;
};

describe('document structure', () => {
  it('outlines the title and headings in order', () => {
    const e = open('<p data-style="title">Handbook</p><p>intro</p><h1>Why</h1><h2>Agree</h2><h2></h2><h3>Deep</h3>');
    expect(headingsOf(e.state.doc).map((h) => [h.level, h.text])).toEqual([
      [0, 'Handbook'],
      [1, 'Why'],
      [2, 'Agree'],
      [3, 'Deep'],
    ]);
    expect(e.getJSON().content?.[0]?.attrs?.blockStyle).toBe('title');
  });

  it('lists a table of contents live and exports the headings', () => {
    const e = open('<h1>One</h1><p>x</p>');
    e.chain().setTextSelection(1).insertTableOfContents().run();
    const toc = document.querySelector('nav[data-toc]');
    expect(toc?.textContent).toContain('One');
    e.chain().focus('end').insertContent('<h2>Two</h2>').run();
    expect(document.querySelector('nav[data-toc]')?.textContent).toContain('Two');
    expect(headingsOfJson(e.getJSON())).toEqual([
      { level: 1, text: 'One' },
      { level: 2, text: 'Two' },
    ]);
  });
});

import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '../extensions';
import { DOC_AUTOFORMATS, applyDocAutoFormat, docAutoFormat, documentIsBlank } from '../autoFormat';
import { DOC_TEMPLATES } from '../templates';
import { deckIsEmpty, STORY_THEME } from '../../slides/autoFormat';
import { blankPresentation } from '../../slides/model';
import { SLIDE_TEMPLATES } from '../../slides/templates';

describe('document autoformat', () => {
  it('offers a contract and an agreement, and every style can start from a real template', () => {
    const names = DOC_AUTOFORMATS.map((s) => s.name);
    expect(names).toContain('Contract');
    expect(names).toContain('Service agreement');
    for (const style of DOC_AUTOFORMATS) {
      expect(style.group).toBeTruthy();
      expect(style.bodyFont).toBeTruthy();
      if (!style.templateKey) continue;
      const template = DOC_TEMPLATES.find((t) => t.key === style.templateKey);
      expect(template?.make().title).toBeTruthy();
    }
  });

  it('undoes an empty-document format in one step', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = new Editor({ element, extensions: documentExtensions({ placeholder: false }), content: '<p></p>' });
    applyDocAutoFormat(editor, docAutoFormat('memo')!);
    expect(documentIsBlank(editor.getJSON())).toBe(false);
    editor.commands.undo();
    expect(documentIsBlank(editor.getJSON())).toBe(true);
    editor.destroy();
    element.remove();
  });

  it('treats an empty page as blank and a sentence as not', () => {
    expect(documentIsBlank({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(true);
    expect(documentIsBlank({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] }] })).toBe(false);
  });
});

describe('slide autoformat', () => {
  it('a new deck is empty, and every story names a theme', () => {
    expect(deckIsEmpty(blankPresentation().body)).toBe(true);
    for (const template of SLIDE_TEMPLATES) {
      expect(STORY_THEME[template.key]).toBeTruthy();
      expect(deckIsEmpty(template.make().body)).toBe(false);
    }
  });
});

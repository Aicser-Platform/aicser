import { Editor } from '@tiptap/core';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from './extensions';
import { commentRanges } from './commentMark';

describe('comment threads in a document', () => {
  it('finds each thread’s words, even when they span several text runs, and they survive a save', () => {
    const editor = new Editor({
      extensions: documentExtensions({ placeholder: false }),
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'Revenue ' },
              { type: 'text', text: 'grew 12%', marks: [{ type: 'comment', attrs: { commentId: 't1' } }] },
              { type: 'text', text: ' in Q3', marks: [{ type: 'comment', attrs: { commentId: 't1' } }, { type: 'bold' }] },
            ],
          },
        ],
      },
    });
    const ranges = commentRanges(editor.state.doc as never);
    const [from, to] = ranges.get('t1')!;
    expect(editor.state.doc.textBetween(from, to)).toBe('grew 12% in Q3');
    expect(JSON.stringify(editor.getJSON())).toContain('"commentId":"t1"');
    editor.destroy();
  });
});

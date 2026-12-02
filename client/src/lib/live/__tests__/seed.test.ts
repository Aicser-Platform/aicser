// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import Collaboration from '@tiptap/extension-collaboration';
import { describe, expect, it } from 'vitest';
import { documentExtensions } from '@/lib/docs/extensions';
import { LiveRoom } from '../room';
import { LiveValue } from '../value';

const socket = { on: () => undefined, off: () => undefined, emit: () => undefined } as never;
const saved = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: 'Hello heading' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Words' }] },
  ],
};

describe('an empty room filled from the saved file', () => {
  it('gets the text and the page setup, whichever is first', async () => {
    const room = new LiveRoom('document', 'x', socket, () => undefined);
    room.seed = true;
    const shared = new LiveValue<{ page: object }>(room, {}, { page: { size: 'a4' } }, { fill: false }); // as the editor does, while it renders
    let updates = 0;
    room.doc.on('update', () => { updates += 1; });
    const editor = new Editor({
      extensions: [...documentExtensions({ collaborative: true } as never), Collaboration.configure({ document: room.doc, field: 'body' })],
      onCreate: ({ editor: e }) => room.fill(() => {
        e.commands.setContent(saved, { emitUpdate: false });
        shared.write();
      }),
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(editor.getText()).toContain('Hello heading');
    expect(room.doc.getXmlFragment('body').toString()).toContain('Words');
    expect(updates).toBe(1); // never half of it
    expect(room.doc.getMap('value').size).toBe(1);
    expect(shared.current.page).toEqual({ size: 'a4' });
    editor.destroy();
  });
  it('is filled once, and only by whoever has the turn', () => {
    const room = new LiveRoom('document', 'x', socket, () => undefined);
    let writes = 0;
    room.fill(() => { writes += 1; });
    room.seed = true;
    room.fill(() => { writes += 1; });
    room.fill(() => { writes += 1; });
    expect(writes).toBe(1);
  });
});

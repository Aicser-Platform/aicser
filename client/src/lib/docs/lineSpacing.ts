import { Extension } from '@tiptap/core';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    lineSpacing: { setLineSpacing: (value: string | null) => ReturnType };
  }
}

const VALUE = /^(?:[1-3](?:\.\d{1,2})?)$/;

/** Space between a paragraph's lines, as a multiple of the text (1.5 is the page's own). */
export const LineSpacing = Extension.create({
  name: 'lineSpacing',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph', 'heading'],
        attributes: {
          lineSpacing: {
            default: null,
            parseHTML: (el) => (VALUE.test(el.style.lineHeight) ? el.style.lineHeight : null),
            renderHTML: (a) => (VALUE.test(String(a.lineSpacing ?? '')) ? { style: `line-height: ${a.lineSpacing}` } : {}),
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setLineSpacing:
        (value) =>
        ({ commands }) =>
          ['paragraph', 'heading'].map((type) => commands.updateAttributes(type, { lineSpacing: value })).some(Boolean),
    };
  },
});

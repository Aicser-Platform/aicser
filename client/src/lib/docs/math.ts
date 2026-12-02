import { InputRule, Node, mergeAttributes } from '@tiptap/core';

/**
 * An equation. The source is TeX (`$...$` inline, `$$...$$` on its own line). The editor draws it with KaTeX;
 * Word receives the TeX source, which Word does not typeset.
 */

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    math: {
      insertMath: (latex?: string, display?: boolean) => ReturnType;
    };
  }
}

export const MathNode = Node.create({
  name: 'math',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => el.getAttribute('data-latex') ?? '',
        renderHTML: (attrs) => ({ 'data-latex': attrs.latex }),
      },
      display: {
        default: false,
        parseHTML: (el) => el.getAttribute('data-display') === 'true',
        renderHTML: (attrs) => ({ 'data-display': attrs.display ? 'true' : 'false' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-math]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { 'data-math': '' })];
  },

  addCommands() {
    return {
      insertMath:
        (latex = 'E = mc^2', display = false) =>
        ({ chain }) =>
          chain()
            .insertContent({ type: this.name, attrs: { latex, display } })
            .run(),
    };
  },

  addInputRules() {
    const rule = (display: boolean) =>
      new InputRule({
        find: (text) => {
          // Anchored to the end of the text before the cursor. The inline form keeps the character before `$`.
          const match = display ? /\$\$([^$]+)\$\$$/.exec(text) : /(^|[^$])\$([^$\n]+)\$$/.exec(text);
          if (!match) return null;
          const latex = (display ? match[1] : match[2]) ?? '';
          if (display) return { index: match.index, text: match[0], data: { latex } };
          const prefix = match[1] ?? '';
          return { index: match.index + prefix.length, text: match[0].slice(prefix.length), data: { latex } };
        },
        handler: ({ range, match, chain }) => {
          const latex = String(match.data?.latex ?? '').trim();
          if (!latex) return null;
          chain().insertContentAt(range, { type: this.name, attrs: { latex, display } }).run();
        },
      });
    return [rule(true), rule(false)];
  },
});

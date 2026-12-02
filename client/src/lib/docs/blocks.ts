import { Node, mergeAttributes, type JSONContent } from '@tiptap/core';

/**
 * Notion-style blocks on top of the page editor:
 * - callout: a tinted note with an emoji
 * - toggle: a disclosure; the first block is the title, the rest hide until it is open
 * - columns: two equal columns
 */

export const CALLOUT_TONES = ['info', 'success', 'warning', 'danger'] as const;
export type CalloutTone = (typeof CALLOUT_TONES)[number];

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    blocks: {
      insertCallout: (attrs?: { emoji?: string; tone?: CalloutTone }) => ReturnType;
      insertToggle: () => ReturnType;
      insertColumns: () => ReturnType;
    };
  }
}

const paragraph = (): JSONContent => ({ type: 'paragraph' });

export const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,
  draggable: true,

  addAttributes() {
    return {
      emoji: {
        default: '💡',
        parseHTML: (el) => el.getAttribute('data-emoji') || '💡',
        renderHTML: (attrs) => ({ 'data-emoji': attrs.emoji }),
      },
      tone: {
        default: 'info',
        parseHTML: (el) => {
          const tone = el.getAttribute('data-tone');
          return CALLOUT_TONES.includes(tone as CalloutTone) ? tone : 'info';
        },
        renderHTML: (attrs) => ({ 'data-tone': attrs.tone }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'aside[data-callout]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['aside', mergeAttributes(HTMLAttributes, { 'data-callout': '', class: 'doc-callout' }), 0];
  },

  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('aside');
      dom.className = 'doc-callout';
      dom.dataset.callout = '';
      dom.dataset.tone = String(node.attrs.tone ?? 'info');
      const emoji = document.createElement('span');
      emoji.className = 'doc-callout__emoji';
      emoji.setAttribute('contenteditable', 'false');
      emoji.textContent = String(node.attrs.emoji ?? '💡');
      const contentDOM = document.createElement('div');
      contentDOM.className = 'doc-callout__body';
      dom.append(emoji, contentDOM);
      return {
        dom,
        contentDOM,
        update: (next) => {
          if (next.type.name !== 'callout') return false;
          dom.dataset.tone = String(next.attrs.tone ?? 'info');
          emoji.textContent = String(next.attrs.emoji ?? '💡');
          return true;
        },
      };
    };
  },

  addCommands() {
    return {
      insertCallout:
        (attrs) =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { emoji: attrs?.emoji ?? '💡', tone: attrs?.tone ?? 'info' },
            content: [paragraph()],
          }),
    };
  },
});

export const Toggle = Node.create({
  name: 'toggle',
  group: 'block',
  content: 'block+',
  defining: true,
  draggable: true,

  addAttributes() {
    return {
      open: {
        default: true,
        parseHTML: (el) => el.getAttribute('data-open') !== 'false',
        renderHTML: (attrs) => ({ 'data-open': attrs.open ? 'true' : 'false' }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-toggle]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-toggle': '', class: 'doc-toggle' }), 0];
  },

  addNodeView() {
    return ({ node, getPos, editor }) => {
      const dom = document.createElement('div');
      dom.className = 'doc-toggle';
      dom.dataset.toggle = '';
      const marker = document.createElement('button');
      marker.type = 'button';
      marker.className = 'doc-toggle__marker';
      marker.setAttribute('contenteditable', 'false');
      const contentDOM = document.createElement('div');
      contentDOM.className = 'doc-toggle__body';
      const paint = (open: boolean) => {
        dom.dataset.open = open ? 'true' : 'false';
        marker.textContent = open ? '▾' : '▸';
        marker.setAttribute('aria-expanded', open ? 'true' : 'false');
        marker.setAttribute('aria-label', open ? 'Collapse' : 'Expand');
      };
      paint(node.attrs.open !== false);
      marker.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const pos = getPos();
        if (typeof pos !== 'number') return;
        const current = editor.state.doc.nodeAt(pos);
        if (!current) return;
        editor.view.dispatch(
          editor.state.tr.setNodeMarkup(pos, undefined, { ...current.attrs, open: current.attrs.open === false })
        );
      });
      dom.append(marker, contentDOM);
      return {
        dom,
        contentDOM,
        update: (next) => {
          if (next.type.name !== 'toggle') return false;
          paint(next.attrs.open !== false);
          return true;
        },
      };
    };
  },

  addCommands() {
    return {
      insertToggle:
        () =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { open: true },
            content: [paragraph(), paragraph()],
          }),
    };
  },
});

export const Column = Node.create({
  name: 'column',
  content: 'block+',
  isolating: true,
  defining: true,

  parseHTML() {
    return [{ tag: 'div[data-column]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-column': '', class: 'doc-column' }), 0];
  },
});

export const Columns = Node.create({
  name: 'columns',
  group: 'block',
  content: 'column{2}',
  defining: true,
  draggable: true,

  parseHTML() {
    return [{ tag: 'div[data-columns]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { 'data-columns': '', class: 'doc-columns' }), 0];
  },

  addCommands() {
    return {
      insertColumns:
        () =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            content: [
              { type: 'column', content: [paragraph()] },
              { type: 'column', content: [paragraph()] },
            ],
          }),
    };
  },
});

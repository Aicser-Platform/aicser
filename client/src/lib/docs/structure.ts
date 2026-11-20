import { Extension, Node, mergeAttributes, type Editor, type JSONContent } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';

/**
 * Document structure shared by the navigation pane, the table of contents and .docx export:
 * - `blockStyle` on paragraphs: Title and Subtitle (Word's built-in styles of the same names)
 * - `headingsOf`: the outline (level, text, position)
 * - `TableOfContents`: a block that lists the headings, always current, linked to each heading
 */

export const PARAGRAPH_STYLES = ['title', 'subtitle'] as const;
export type ParagraphStyle = (typeof PARAGRAPH_STYLES)[number];

export const BlockStyles = Extension.create({
  name: 'blockStyles',
  addGlobalAttributes() {
    return [
      {
        types: ['paragraph'],
        attributes: {
          blockStyle: {
            default: null,
            parseHTML: (el) => {
              // data-style from our own HTML; doc-title / doc-subtitle from .docx import (Word's styles).
              const v = el.getAttribute('data-style') ?? (el.classList.contains('doc-title') ? 'title' : el.classList.contains('doc-subtitle') ? 'subtitle' : null);
              return PARAGRAPH_STYLES.includes(v as ParagraphStyle) ? v : null;
            },
            renderHTML: (attrs) => (attrs.blockStyle ? { 'data-style': attrs.blockStyle } : {}),
          },
        },
      },
    ];
  },
});

export interface OutlineItem {
  level: number;
  text: string;
  pos: number;
  id: string;
}

/** Headings in document order (Title counts as level 0, so it leads the outline as in Word's navigation pane). */
export function headingsOf(doc: PMNode): OutlineItem[] {
  const out: OutlineItem[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      out.push({ level: Number(node.attrs.level) || 1, text: node.textContent.trim(), pos, id: `h-${pos}` });
      return false;
    }
    if (node.type.name === 'paragraph' && node.attrs.blockStyle === 'title') {
      out.push({ level: 0, text: node.textContent.trim(), pos, id: `h-${pos}` });
      return false;
    }
    return node.isBlock && node.type.name !== 'tableOfContents';
  });
  return out.filter((h) => h.text);
}

/** Headings of a saved document (JSON), for export. */
export function headingsOfJson(doc: JSONContent, maxLevel = 3): { level: number; text: string }[] {
  const out: { level: number; text: string }[] = [];
  const text = (n: JSONContent): string => (n.text ?? '') + (n.content ?? []).map(text).join('');
  const walk = (n: JSONContent) => {
    if (n.type === 'heading') {
      const level = Number(n.attrs?.level) || 1;
      if (level <= maxLevel && text(n).trim()) out.push({ level, text: text(n).trim() });
      return;
    }
    (n.content ?? []).forEach(walk);
  };
  walk(doc);
  return out;
}

/** Move the cursor to a heading and bring it into view. */
export function goTo(editor: Editor, pos: number): void {
  editor.chain().focus().setTextSelection(pos + 1).scrollIntoView().run();
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof HTMLElement) dom.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    tableOfContents: { insertTableOfContents: () => ReturnType };
  }
}

/**
 * A table of contents: an atom block drawn from the current headings on every change (nothing to
 * "update"), each entry jumping to its heading. In .docx it becomes Word's own TOC field.
 */
export const TableOfContents = Node.create({
  name: 'tableOfContents',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: true,
  addAttributes() {
    return { maxLevel: { default: 3 } };
  },
  parseHTML() {
    return [{ tag: 'nav[data-toc]' }];
  },
  renderHTML({ HTMLAttributes }) {
    return ['nav', mergeAttributes(HTMLAttributes, { 'data-toc': '', class: 'doc-toc' })];
  },
  addCommands() {
    return {
      insertTableOfContents:
        () =>
        ({ commands }) =>
          commands.insertContent({ type: this.name }),
    };
  },
  addNodeView() {
    return ({ editor, node }) => {
      const dom = document.createElement('nav');
      dom.className = 'doc-toc';
      dom.setAttribute('data-toc', '');
      dom.setAttribute('aria-label', 'Table of contents');
      dom.contentEditable = 'false';
      const draw = () => {
        const max = Number(node.attrs.maxLevel) || 3;
        const items = headingsOf(editor.state.doc).filter((h) => h.level >= 1 && h.level <= max);
        dom.replaceChildren();
        const title = document.createElement('p');
        title.className = 'doc-toc__title';
        title.textContent = 'Contents';
        dom.append(title);
        if (!items.length) {
          const empty = document.createElement('p');
          empty.className = 'doc-toc__empty';
          empty.textContent = 'Headings will be listed here.';
          dom.append(empty);
        }
        for (const h of items) {
          const a = document.createElement('a');
          a.href = '#';
          a.className = `doc-toc__item doc-toc__item--${h.level}`;
          a.textContent = h.text;
          a.addEventListener('click', (e) => {
            e.preventDefault();
            goTo(editor, h.pos);
          });
          dom.append(a);
        }
      };
      draw();
      editor.on('update', draw);
      return {
        dom,
        destroy: () => editor.off('update', draw),
        ignoreMutation: () => true,
      };
    };
  },
});

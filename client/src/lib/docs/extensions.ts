import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import { TableCell, TableHeader, TableKit } from '@tiptap/extension-table';
import TextAlign from '@tiptap/extension-text-align';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { CharacterCount, Placeholder } from '@tiptap/extensions';
import type { Extensions, NodeViewRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Callout, Column, Columns, Toggle } from './blocks';
import { CommentMark } from './commentMark';
import { LineSpacing } from './lineSpacing';
import { LiveChart } from './liveChart';
import { MathNode } from './math';
import { PageBreak } from './pageBreak';
import { SmartField } from './smartField';
import { SuggestionMarks } from './suggest';
import { BlockStyles, TableOfContents } from './structure';

/** The colour behind a table cell. */
const CELL_COLOR = {
  default: null,
  parseHTML: (el: HTMLElement) => /^#[0-9a-f]{6}$/i.exec(el.getAttribute('data-background') ?? '')?.[0] ?? null,
  renderHTML: (attrs: Record<string, unknown>) =>
    typeof attrs.background === 'string' && /^#[0-9a-f]{6}$/i.test(attrs.background) ? { 'data-background': attrs.background, style: `background-color: ${attrs.background}` } : {},
};

/** Images a document may hold: inline `data:` images only (no remote images: they would track readers and break .docx export). */
export const isDataImage = (src: unknown): src is string =>
  typeof src === 'string' && /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src);

/**
 * Links a document may hold: web and mail links, and pages of this app (`/docs/<id>`, a wiki link to another
 * document). Pasted `javascript:`, `file:` or protocol-relative (`//host`) links are dropped.
 */
export const isSafeLink = (href: string) => /^(https?:|mailto:)/i.test(href) || /^\/(?!\/)[\w\-./?=&%#~]*$/.test(href);

/** The id of the document or deck an in-app link points to, if it is one. */
export const linkedFileId = (href: string): string | null => /^\/(?:docs|slides)\/([0-9a-f-]{36})(?:[?#].*)?$/i.exec(href)?.[1] ?? null;

/**
 * The Docs editor's schema. Shared by the editor, .docx import (HTML → JSON) and tests, so every document is read
 * with the same nodes and marks.
 */
export function documentExtensions({
  placeholder = true,
  liveChartView,
  mathView,
  fieldView,
  collaborative = false,
}: { placeholder?: boolean; liveChartView?: NodeViewRenderer; mathView?: NodeViewRenderer; fieldView?: NodeViewRenderer; collaborative?: boolean } = {}): Extensions {
  return [
    StarterKit.configure({
      // Edited together: Yjs keeps each person's own undo (Collaboration), the built-in history would undo others.
      ...(collaborative ? { undoRedo: false as const } : {}),
      link: {
        openOnClick: false,
        autolink: true,
        defaultProtocol: 'https',
        isAllowedUri: (url) => isSafeLink(url),
      },
    }),
    TextStyleKit,
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    Highlight.configure({ multicolor: true }),
    Subscript,
    Superscript,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true }, tableCell: false, tableHeader: false }),
    TableCell.extend({ addAttributes() { return { ...this.parent?.(), background: CELL_COLOR }; } }),
    TableHeader.extend({ addAttributes() { return { ...this.parent?.(), background: CELL_COLOR }; } }),
    Image.configure({ allowBase64: true, inline: false }).extend({
      addAttributes() {
        return {
          ...this.parent?.(),
          // Where it stands on the page; its width is in pixels, as Word keeps it.
          align: {
            default: null,
            parseHTML: (el) => (['center', 'right'].includes(el.getAttribute('data-align') ?? '') ? el.getAttribute('data-align') : null),
            renderHTML: (attrs) => (attrs.align ? { 'data-align': attrs.align } : {}),
          },
        };
      },
      // Drop images that aren't inline data (e.g. a pasted <img src="https://…">).
      parseHTML: () => [{ tag: 'img[src]', getAttrs: (el) => (isDataImage(el.getAttribute('src')) ? null : false) }],
    }),
    PageBreak,
    Callout,
    Toggle,
    Column,
    Columns,
    BlockStyles,
    LineSpacing,
    TableOfContents,
    // The editor draws the chart; import, export and tests use the schema alone.
    liveChartView ? LiveChart.extend({ addNodeView: () => liveChartView }) : LiveChart,
    mathView ? MathNode.extend({ addNodeView: () => mathView }) : MathNode,
    SmartField.configure({ view: fieldView ?? null }),
    CommentMark,
    ...SuggestionMarks,
    CharacterCount,
    ...(placeholder ? [Placeholder.configure({ placeholder: 'Start writing…' })] : []),
  ];
}

'use client';

import type { Editor, JSONContent } from '@tiptap/react';
import {
  Code2,
  Columns2,
  FilePlus2,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  List,
  ListChecks,
  ListOrdered,
  ListTree,
  Minus,
  Sigma,
  Quote,
  SquareChevronDown,
  Table2,
  Type,
  Lightbulb,
  CalendarDays,
  FingerprintPattern,
  PenLine,
  Stamp,
  UserRound,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { insertField, newFieldId, today } from '@/lib/docs/smartField';
import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { LucideIcon } from 'lucide-react';
import { pickImages } from '@/lib/office/files';
import { toast } from 'sonner';
import { TableSizeGrid } from '@/components/docs/TableSizeGrid';
import { UiText, useUiText } from '@/lib/i18n/uiText';
import { plainError } from '@/lib/ui/plainError';

interface Item {
  id: string;
  label: string;
  hint: string;
  icon: LucideIcon;
  run: (editor: Editor) => void;
}

const ITEMS: Item[] = [
  { id: 'text', label: 'Text', hint: 'Plain paragraph', icon: Type, run: (e) => e.chain().focus().setParagraph().run() },
  { id: 'h1', label: 'Heading 1', hint: 'Large heading', icon: Heading1, run: (e) => e.chain().focus().setHeading({ level: 1 }).run() },
  { id: 'h2', label: 'Heading 2', hint: 'Section heading', icon: Heading2, run: (e) => e.chain().focus().setHeading({ level: 2 }).run() },
  { id: 'h3', label: 'Heading 3', hint: 'Small heading', icon: Heading3, run: (e) => e.chain().focus().setHeading({ level: 3 }).run() },
  { id: 'bullet', label: 'Bulleted list', hint: 'A list of points', icon: List, run: (e) => e.chain().focus().toggleBulletList().run() },
  { id: 'numbered', label: 'Numbered list', hint: 'A numbered list', icon: ListOrdered, run: (e) => e.chain().focus().toggleOrderedList().run() },
  { id: 'todo', label: 'To-do', hint: 'A checklist', icon: ListChecks, run: (e) => e.chain().focus().toggleTaskList().run() },
  { id: 'quote', label: 'Quote', hint: 'A quoted passage', icon: Quote, run: (e) => e.chain().focus().toggleBlockquote().run() },
  { id: 'callout', label: 'Callout', hint: 'A highlighted note', icon: Lightbulb, run: (e) => e.chain().focus().insertCallout().run() },
  { id: 'toggle', label: 'Toggle', hint: 'A heading that folds', icon: SquareChevronDown, run: (e) => e.chain().focus().insertToggle().run() },
  { id: 'code', label: 'Code', hint: 'A code block', icon: Code2, run: (e) => e.chain().focus().toggleCodeBlock().run() },
  { id: 'divider', label: 'Divider', hint: 'A horizontal line', icon: Minus, run: (e) => e.chain().focus().setHorizontalRule().run() },
  { id: 'columns', label: 'Two columns', hint: 'Text side by side', icon: Columns2, run: (e) => e.chain().focus().insertColumns().run() },
  {
    id: 'table',
    label: 'Table',
    hint: 'A table with a header',
    icon: Table2,
    run: (e) => e.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  { id: 'toc', label: 'Table of contents', hint: 'Headings in this document', icon: ListTree, run: (e) => e.chain().focus().insertTableOfContents().run() },
  { id: 'math', label: 'Equation', hint: 'TeX, drawn with KaTeX', icon: Sigma, run: (e) => e.chain().focus().insertMath('E = mc^2').run() },
  { id: 'break', label: 'Page break', hint: 'Start the next page', icon: FilePlus2, run: (e) => e.chain().focus().setPageBreak().run() },
  {
    id: 'image',
    label: 'Image',
    hint: 'A picture from your computer',
    icon: ImagePlus,
    run: (e) => {
      void pickImages(1)
        .then(([image]) => {
          if (image) e.chain().focus().setImage({ src: image.dataUrl, alt: image.name }).run();
        })
        .catch((error: unknown) => toast.error(plainError(error)));
    },
  },
];

interface SlashState {
  query: string;
  from: number;
  to: number;
  top: number;
  left: number;
}

/** The `/` menu: type a slash at the start of a line (or after a space) and pick a block. */
export function SlashMenu({ editor, canSign = false }: Readonly<{ editor: Editor; canSign?: boolean }>) {
  const uiText = useUiText();
  const t = useTranslations('docs_fields');
  const [slash, setSlash] = useState<SlashState | null>(null);
  const [index, setIndex] = useState(0);
  const [sizing, setSizing] = useState(false);

  useEffect(() => {
    const read = () => {
      const { selection } = editor.state;
      if (!selection.empty || !editor.isEditable) {
        setSlash(null);
        setSizing(false);
        return;
      }
      const $from = selection.$from;
      if ($from.parent.type.name !== 'paragraph') {
        setSlash(null);
        setSizing(false);
        return;
      }
      const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc');
      const match = /(?:^|\s)\/([^\s/]*)$/.exec(before);
      if (!match) {
        setSlash(null);
        setSizing(false);
        return;
      }
      const query = match[1] ?? '';
      const coords = editor.view.coordsAtPos($from.pos);
      setSlash({
        query,
        from: $from.pos - query.length - 1,
        to: $from.pos,
        top: coords.bottom + 4,
        left: coords.left,
      });
    };
    editor.on('selectionUpdate', read);
    editor.on('transaction', read);
    return () => {
      editor.off('selectionUpdate', read);
      editor.off('transaction', read);
    };
  }, [editor]);

  const items = useMemo(() => {
    const q = (slash?.query ?? '').toLowerCase();
    const fields: Item[] = [
      { id: 'person', label: t('person'), hint: t('person_hint'), icon: UserRound, run: (e) => e.chain().focus().insertContent('@').run() },
      { id: 'date', label: t('date'), hint: t('date_hint'), icon: CalendarDays, run: (e) => insertField(e, { kind: 'date', value: today() }) },
      ...(canSign
        ? ([['sign', PenLine], ['stamp', Stamp], ['thumb', FingerprintPattern]] as const).map(([mark, icon]): Item => ({
            id: `sign-${mark}`, label: t(`place_${mark}`), hint: t('place_hint'), icon, run: (e) => insertField(e, { kind: 'signature', id: newFieldId(), mark }),
          }))
        : []),
    ];
    return [...ITEMS, ...fields].filter((item) => item.label.toLowerCase().includes(q) || item.id.includes(q));
  }, [slash?.query, canSign, t]);

  useEffect(() => {
    setIndex(0);
  }, [slash?.query]);

  useEffect(() => {
    if (!slash) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (sizing) {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          setSizing(false);
        }
        return;
      }
      if (!items.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        event.stopPropagation();
        setIndex((i) => (i + 1) % items.length);
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        event.stopPropagation();
        setIndex((i) => (i - 1 + items.length) % items.length);
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        event.stopPropagation();
        apply(items[index] ?? items[0]!);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setSlash(null);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  });

  const apply = (item: Item) => {
    if (!slash) return;
    if (item.id === 'table') {
      setSizing(true);
      return;
    }
    const { from, to } = slash;
    const content = blockContent(item.id);
    editor
      .chain()
      .focus()
      .deleteRange({ from, to })
      .command(({ tr }) => {
        if (!content) return true;
        const $pos = tr.selection.$from;
        const node = editor.schema.nodeFromJSON(content);
        if ($pos.parent.type.name === 'paragraph' && $pos.parent.textContent === '') {
          tr.replaceWith($pos.before(), $pos.after(), node);
        } else {
          tr.insert($pos.after(), node);
        }
        return true;
      })
      .run();
    if (!content) item.run(editor);
    setSlash(null);
  };

  const insertTable = (rows: number, cols: number) => {
    if (!slash) return;
    const { from, to } = slash;
    editor.chain().focus().deleteRange({ from, to }).insertTable({ rows, cols, withHeaderRow: true }).run();
    setSizing(false);
    setSlash(null);
  };

  if (!slash || (!sizing && !items.length) || typeof document === 'undefined') return null;
  return createPortal(
    <div className="doc-slash" style={{ top: slash.top, left: slash.left }} role="listbox" aria-label={uiText("Insert a block")}>
      {sizing ? (
        <>
          <p className="m-0 px-2 py-1 text-sm font-medium"><UiText s="Table size" /></p>
          <TableSizeGrid onPick={insertTable} />
        </>
      ) : items.map((item, i) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={i === index}
            className={`doc-slash__item ${i === index ? 'doc-slash__item--active' : ''}`}
            onMouseDown={(event) => {
              event.preventDefault();
              apply(item);
            }}
            onMouseEnter={() => setIndex(i)}
          >
            <Icon aria-hidden="true" />
            <span className="min-w-0">
              <span className="block truncate">{item.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{item.hint}</span>
            </span>
          </button>
        );
      })}
    </div>,
    document.body,
  );
}

/** Blocks that replace the empty slash paragraph, so they are not nested inside it. */
function blockContent(id: string): JSONContent | null {
  const paragraph = (): JSONContent => ({ type: 'paragraph' });
  switch (id) {
    case 'callout':
      return { type: 'callout', attrs: { emoji: '💡', tone: 'info' }, content: [paragraph()] };
    case 'toggle':
      return { type: 'toggle', attrs: { open: true }, content: [paragraph(), paragraph()] };
    case 'columns':
      return {
        type: 'columns',
        content: [
          { type: 'column', content: [paragraph()] },
          { type: 'column', content: [paragraph()] },
        ],
      };
    case 'divider':
      return { type: 'horizontalRule' };
    case 'break':
      return { type: 'pageBreak' };
    case 'toc':
      return { type: 'tableOfContents' };
    default:
      return null;
  }
}

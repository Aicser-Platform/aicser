'use client';

import type { Editor } from '@tiptap/react';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUiText } from '@/lib/i18n/uiText';

interface Edge {
  top: number;
  left: number;
  right: number;
  bottom: number;
  lastRow: boolean;
  lastCol: boolean;
}

/** A small plus on the table's right or bottom edge when the cursor is in the last column or row. */
export function TableHandles({ editor }: Readonly<{ editor: Editor }>) {
  const uiText = useUiText();
  const [edge, setEdge] = useState<Edge | null>(null);

  useEffect(() => {
    const read = () => {
      if (!editor.isEditable || !editor.isActive('table')) {
        setEdge(null);
        return;
      }
      const { $from } = editor.state.selection;
      let cell = -1;
      let row = -1;
      let table = -1;
      for (let depth = $from.depth; depth > 0; depth -= 1) {
        const name = $from.node(depth).type.name;
        if (cell < 0 && (name === 'tableCell' || name === 'tableHeader')) cell = depth;
        else if (row < 0 && name === 'tableRow') row = depth;
        else if (table < 0 && name === 'table') table = depth;
      }
      if (cell < 0 || row < 0 || table < 0) {
        setEdge(null);
        return;
      }
      const lastCol = $from.index(row) === $from.node(row).childCount - 1;
      const lastRow = $from.index(table) === $from.node(table).childCount - 1;
      if (!lastCol && !lastRow) {
        setEdge(null);
        return;
      }
      const dom = editor.view.nodeDOM($from.before(table));
      const tableEl = dom instanceof HTMLTableElement ? dom : dom instanceof HTMLElement ? dom.querySelector('table') : null;
      if (!tableEl) {
        setEdge(null);
        return;
      }
      const box = tableEl.getBoundingClientRect();
      setEdge({ top: box.top, left: box.left, right: box.right, bottom: box.bottom, lastRow, lastCol });
    };
    read();
    editor.on('selectionUpdate', read);
    editor.on('transaction', read);
    window.addEventListener('scroll', read, true);
    window.addEventListener('resize', read);
    return () => {
      editor.off('selectionUpdate', read);
      editor.off('transaction', read);
      window.removeEventListener('scroll', read, true);
      window.removeEventListener('resize', read);
    };
  }, [editor]);

  if (!edge || typeof document === 'undefined') return null;
  const add = (how: 'row' | 'column') => {
    const chain = editor.chain().focus();
    if (how === 'row') chain.addRowAfter().run();
    else chain.addColumnAfter().run();
  };
  return createPortal(
    <>
      {edge.lastCol && (
        <button
          type="button"
          className="doc-table-handle"
          style={{ top: (edge.top + edge.bottom) / 2, left: edge.right + 4 }}
          aria-label={uiText("Add column")}
          title={uiText("Add column")}
          onMouseDown={(event) => {
            event.preventDefault();
            add('column');
          }}
        >
          <Plus />
        </button>
      )}
      {edge.lastRow && (
        <button
          type="button"
          className="doc-table-handle"
          style={{ top: edge.bottom + 4, left: (edge.left + edge.right) / 2 }}
          aria-label={uiText("Add row")}
          title={uiText("Add row")}
          onMouseDown={(event) => {
            event.preventDefault();
            add('row');
          }}
        >
          <Plus />
        </button>
      )}
    </>,
    document.body
  );
}

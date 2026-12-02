import type { Editor, JSONContent } from '@tiptap/react';
import type { Node as PmNode } from '@tiptap/pm/model';

export interface TableAt {
  node: PmNode;
  pos: number;
  /** The cursor's row and column (columns as laid out, merged cells counted by their width). */
  row: number;
  column: number;
}

/** The table the cursor is in. */
export function tableAt(editor: Editor): TableAt | null {
  const { $from } = editor.state.selection;
  for (let d = $from.depth; d > 0; d -= 1) {
    if ($from.node(d).type.name !== 'table') continue;
    const node = $from.node(d);
    const row = $from.index(d);
    let column = 0;
    const rowNode = node.child(row);
    for (let i = 0; i < ($from.depth > d ? $from.index(d + 1) : 0); i += 1) column += Number(rowNode.child(i).attrs.colspan) || 1;
    return { node, pos: $from.before(d), row, column };
  }
  return null;
}

/** Merged cells make rows that can't simply change places. */
const merged = (table: PmNode): boolean => {
  let found = false;
  table.descendants((n) => {
    if (n.type.name === 'tableCell' || n.type.name === 'tableHeader') {
      if ((Number(n.attrs.colspan) || 1) > 1 || (Number(n.attrs.rowspan) || 1) > 1) found = true;
      return false;
    }
    return !found;
  });
  return found;
};

export const canSort = (editor: Editor): boolean => {
  const at = tableAt(editor);
  return Boolean(at && !merged(at.node) && at.node.childCount > 2);
};

/** Numbers as numbers (with thousands, currency or %), dates by date, the rest as words. */
export function sortKey(text: string): number | string {
  const plain = text.trim();
  const number = plain.replace(/[\s,$€£¥៛%]/g, '').replace(/^\((.*)\)$/, '-$1');
  if (number && Number.isFinite(Number(number))) return Number(number);
  if (/^\d{4}-\d{2}-\d{2}/.test(plain)) return Date.parse(plain);
  return plain.toLowerCase();
}

/** Sorts the rows below the header by the cursor's column; empty cells last. */
export function sortRows(editor: Editor, direction: 1 | -1): boolean {
  const at = tableAt(editor);
  if (!at || !canSort(editor)) return false;
  const rows = Array.from({ length: at.node.childCount }, (_, i) => at.node.child(i));
  const header = rows[0]!.firstChild?.type.name === 'tableHeader' ? 1 : 0;
  const body = rows.slice(header).map((node, i) => ({ node, i, text: node.childCount > at.column ? node.child(at.column).textContent : '' }));
  body.sort((a, b) => {
    if (!a.text.trim() || !b.text.trim()) return Number(!a.text.trim()) - Number(!b.text.trim()) || a.i - b.i;
    const x = sortKey(a.text);
    const y = sortKey(b.text);
    const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true });
    return order * direction || a.i - b.i;
  });
  const next = at.node.type.create(at.node.attrs, [...rows.slice(0, header), ...body.map((r) => r.node)], at.node.marks);
  return editor.chain().focus().command(({ tr }) => {
    tr.replaceWith(at.pos, at.pos + at.node.nodeSize, next);
    return true;
  }).run();
}

/** Every column the same width again. */
export function evenColumns(editor: Editor): boolean {
  const at = tableAt(editor);
  if (!at) return false;
  return editor.chain().focus().command(({ tr }) => {
    at.node.descendants((n, offset) => {
      if (n.type.name !== 'tableCell' && n.type.name !== 'tableHeader') return true;
      if (n.attrs.colwidth) tr.setNodeAttribute(at.pos + 1 + offset, 'colwidth', null);
      return false;
    });
    return true;
  }).run();
}

/** The table as lines of text, cells apart by tabs. */
export function tableToText(editor: Editor): boolean {
  const at = tableAt(editor);
  if (!at) return false;
  const lines: JSONContent[] = [];
  at.node.forEach((row) => {
    const text = Array.from({ length: row.childCount }, (_, i) => row.child(i).textBetween(0, row.child(i).content.size, ' ')).join('\t');
    lines.push({ type: 'paragraph', ...(text.trim() ? { content: [{ type: 'text', text }] } : {}) });
  });
  return editor.chain().focus().insertContentAt({ from: at.pos, to: at.pos + at.node.nodeSize }, lines).run();
}

/** The colour behind the selected cells (none: no colour). */
export function setCellColor(editor: Editor, color: string | null): boolean {
  return editor.chain().focus().setCellAttribute('background', color).run();
}

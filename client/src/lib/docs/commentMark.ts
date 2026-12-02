import { Mark, mergeAttributes } from '@tiptap/core';

/**
 * The words a comment thread is about (Word's and Google Docs' comment highlight). The mark holds only
 * the thread's id; the comments themselves live on the server (office_file_comments). Typing at the
 * edge of the marked words doesn't extend it.
 */
export const CommentMark = Mark.create({
  name: 'comment',
  inclusive: false,
  excludes: '',

  addAttributes() {
    return {
      commentId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-comment-id'),
        renderHTML: (attrs) => (attrs.commentId ? { 'data-comment-id': attrs.commentId } : {}),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-comment-id]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes(HTMLAttributes, { class: 'doc-comment' }), 0];
  },
});

/** Where each comment thread's words are in the document: thread id → [from, to]. */
export function commentRanges(doc: {
  descendants: (f: (node: { isText: boolean; nodeSize: number; marks: readonly { type: { name: string }; attrs: Record<string, unknown> }[] }, pos: number) => void) => void;
}): Map<string, [number, number]> {
  const out = new Map<string, [number, number]>();
  doc.descendants((node, pos) => {
    if (!node.isText) return;
    for (const m of node.marks) {
      if (m.type.name !== 'comment' || typeof m.attrs.commentId !== 'string') continue;
      const id = m.attrs.commentId;
      const cur = out.get(id);
      out.set(id, cur ? [Math.min(cur[0], pos), Math.max(cur[1], pos + node.nodeSize)] : [pos, pos + node.nodeSize]);
    }
  });
  return out;
}

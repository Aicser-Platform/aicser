'use client';

import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { goTo, headingsOf } from '@/lib/docs/structure';

/** Word's Navigation pane: the title and headings, indented by level; the one the cursor is in is marked. */
export function NavigationPane({ editor, onClose }: Readonly<{ editor: Editor; onClose: () => void }>) {
  const { items, at } = useEditorState({
    editor,
    selector: ({ editor: e }) => {
      const list = headingsOf(e.state.doc);
      const cursor = e.state.selection.from;
      let current = -1;
      list.forEach((h, i) => {
        if (h.pos <= cursor) current = i;
      });
      return { items: list, at: current };
    },
    equalityFn: (a, b) => !!b && a.at === b.at && a.items.length === b.items.length && a.items.every((h, i) => h.text === b.items[i]?.text && h.pos === b.items[i]?.pos),
  });
  return (
    <aside className="doc-nav flex w-64 shrink-0 flex-col border-r bg-background" aria-label="Navigation">
      <div className="flex items-center justify-between px-3 py-2">
        <h2 className="text-sm font-semibold">Navigation</h2>
        <Button size="icon-sm" variant="ghost" aria-label="Close navigation" onClick={onClose}>
          <X />
        </Button>
      </div>
      {items.length ? (
        <ol className="min-h-0 flex-1 overflow-auto px-2 pb-3 text-sm">
          {items.map((h, i) => (
            <li key={h.id}>
              <button
                type="button"
                className={`doc-nav__item block w-full truncate rounded px-2 py-1 text-left hover:bg-muted ${i === at ? 'bg-muted font-medium' : ''}`}
                style={{ paddingLeft: `${0.5 + Math.max(0, h.level - 1) * 0.9}rem` }}
                aria-current={i === at ? 'location' : undefined}
                title={h.text}
                onClick={() => goTo(editor, h.pos)}
              >
                {h.level === 0 ? <strong>{h.text}</strong> : h.text}
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="px-3 text-sm text-muted-foreground">Add headings (or a title) and they appear here.</p>
      )}
    </aside>
  );
}

'use client';

import type { Editor } from '@tiptap/react';
import { useEditorState } from '@tiptap/react';
import { useQuery } from '@tanstack/react-query';
import { FileText, X } from 'lucide-react';
import Link from 'next/link';
import { useProjectStore } from '@/stores/useProjectStore';
import { fetchApi } from '@/utils/api';
import { Button } from '@/components/aicser-ui/button';
import { goTo, headingsOf } from '@/lib/docs/structure';
import { UiText, useUiText } from '@/lib/i18n/uiText';

/** Word's Navigation pane: the title and headings, indented by level; the one the cursor is in is marked. */
export function NavigationPane({ editor, documentId, onClose }: Readonly<{ editor: Editor; documentId?: string; onClose: () => void }>) {
  const uiText = useUiText();
  // The wiki's "linked from": pages that link to this one (only those the reader can open).
  const project = useProjectStore((s) => s.currentProjectId);
  const backlinks = useQuery({
    queryKey: ['doc-backlinks', documentId, project],
    enabled: !!documentId,
    queryFn: () =>
      fetchApi<{ items?: { id: string; title: string }[] }>(
        `api/office-files?kind=document&links_to=${encodeURIComponent(documentId ?? '')}${project ? `&project_id=${encodeURIComponent(String(project))}` : ''}`
      ).then(
        (r) => r.items ?? []
      ),
    staleTime: 30_000,
  });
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
    <aside className="doc-nav flex w-64 shrink-0 flex-col border-r bg-background" aria-label={uiText("Navigation")}>
      <div className="flex items-center justify-between px-3 py-2">
        <h2 className="text-sm font-semibold"><UiText s="Navigation" /></h2>
        <Button size="icon-sm" variant="ghost" aria-label={uiText("Close navigation")} onClick={onClose}>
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
        <p className="px-3 text-sm text-muted-foreground"><UiText s="Add headings (or a title) and they appear here." /></p>
      )}
      {backlinks.data?.length ? (
        <section className="border-t px-3 py-2" aria-label={uiText("Linked from")}>
          <h3 className="m-0 mb-1 text-xs font-semibold text-muted-foreground"><UiText s="Linked from" /></h3>
          <ul className="m-0 list-none p-0 text-sm">
            {backlinks.data.map((d) => (
              <li key={d.id}>
                <Link href={`/docs/${d.id}`} className="flex items-center gap-2 rounded px-1 py-1 text-foreground no-underline hover:bg-muted">
                  <FileText className="size-3.5 shrink-0 text-file-doc" aria-hidden="true" />
                  <span className="truncate">{d.title || 'Untitled document'}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </aside>
  );
}

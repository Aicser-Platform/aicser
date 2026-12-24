'use client';

import { useQuery } from '@tanstack/react-query';
import { FileText, Loader2 } from 'lucide-react';
import { useDeferredValue } from 'react';
import { useProjectStore } from '@/stores/useProjectStore';
import { fetchApi } from '@/utils/api';
import { UiText, useUiText } from '@/lib/i18n/uiText';

type Row = { id: string; title: string };

/** Documents to link to, found by title or by the words inside (the wiki's "link to a page"). */
export function PageLinkSearch({ query, exclude, onPick }: Readonly<{ query: string; exclude?: string; onPick: (row: Row) => void }>) {
  const uiText = useUiText();
  const q = useDeferredValue(query.trim());
  const project = useProjectStore((s) => s.currentProjectId);
  const pages = useQuery({
    queryKey: ['doc-link-pages', project, q],
    queryFn: () => {
      const qs = new URLSearchParams({ kind: 'document' });
      if (project) qs.set('project_id', String(project));
      if (q && !/^[a-z]+:|^\//i.test(q)) qs.set('q', q);
      return fetchApi<{ items?: Row[] }>(`api/office-files?${qs.toString()}`).then((r) => (r.items ?? []).filter((d) => d.id !== exclude).slice(0, 8));
    },
    staleTime: 15_000,
  });
  if (/^[a-z]+:|^\//i.test(q)) return null;
  return (
    <div className="mt-2 border-t pt-2">
      <p className="m-0 mb-1 text-xs text-muted-foreground"><UiText s="Or link to a page" /></p>
      {pages.isLoading ? (
        <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label={uiText("Loading pages")} />
      ) : pages.data?.length ? (
        <ul className="m-0 max-h-56 list-none overflow-y-auto p-0">
          {pages.data.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1 text-left text-sm hover:bg-muted"
                onClick={() => onPick(d)}
              >
                <FileText className="size-4 shrink-0 text-file-doc" aria-hidden="true" />
                <span className="truncate">{d.title || 'Untitled document'}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="m-0 text-xs text-muted-foreground"><UiText s="No page matches." /></p>
      )}
    </div>
  );
}

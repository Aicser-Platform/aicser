'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useDeferredValue, useState } from 'react';
import { relativeTime } from '@/components/drive/format';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { FILE_TYPES, type FileType } from '@/lib/office/fileTypes';
import { documentStore } from '@/lib/docs/model';
import { presentationStore } from '@/lib/slides/model';
import { cn } from '@/lib/ui/utils';
import { notebookService } from '@/services/notebookService';
import { workbookService } from '@/services/workbookService';
import { useProjectStore } from '@/stores/useProjectStore';

export type SwitchItem = { id: string; title: string; updated: string | null };

const LIST: Record<FileType, { href: string; load: (projectId: string | null) => Promise<SwitchItem[]> }> = {
  sheet: {
    href: '/sheets',
    load: async (p) =>
      ((await workbookService.list(p)).items ?? []).map((w) => ({
        id: w.id,
        title: w.title,
        updated: w.updated_at,
      })),
  },
  doc: {
    href: '/docs',
    load: async (p) =>
      (await documentStore.list(p)).map((f) => ({ id: f.id, title: f.title, updated: f.updatedAt ? new Date(f.updatedAt).toISOString() : null })),
  },
  slides: {
    href: '/slides',
    load: async (p) =>
      (await presentationStore.list(p)).map((f) => ({ id: f.id, title: f.title, updated: f.updatedAt ? new Date(f.updatedAt).toISOString() : null })),
  },
  notebook: {
    href: '/notebooks',
    load: async (p) =>
      ((await notebookService.list(p)).items ?? []).map((n) => ({ id: n.id, title: n.title, updated: n.updated_at ?? null })),
  },
};

/** Most recently changed first, filtered by the search words; the open file stays in the list (marked). */
export function switchList(items: SwitchItem[], needle: string, limit = 12): SwitchItem[] {
  const words = needle.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return [...items]
    .filter((i) => words.every((w) => (i.title || '').toLowerCase().includes(w)))
    .sort((a, b) => (Date.parse(b.updated ?? '') || 0) - (Date.parse(a.updated ?? '') || 0))
    .slice(0, limit);
}

/**
 * The file's icon beside its title: click it to jump to another file of the same kind (recent first, searchable),
 * without going back to the list. Sheets, Docs, Slides and Notebooks.
 */
export function FileSwitcher({ fileType, currentId }: Readonly<{ fileType: FileType; currentId: string }>) {
  const t = useTranslations('fileSwitcher');
  const kind = FILE_TYPES[fileType];
  const list = LIST[fileType];
  const raw = useProjectStore((s) => s.currentProjectId);
  const projectId = raw === null || raw === undefined ? null : String(raw);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const needle = useDeferredValue(search);
  const files = useQuery({
    queryKey: ['file-switcher', fileType, projectId],
    queryFn: () => list.load(projectId),
    enabled: open,
    staleTime: 30_000,
  });
  const shown = switchList(files.data ?? [], needle);
  const hrefOf = (id: string) => `${list.href}/${encodeURIComponent(id)}`;

  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setSearch(''); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="inline-flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          aria-label={t(`open_other_${fileType}`)}
          title={t(`open_other_${fileType}`)}
        >
          <kind.icon className={cn('size-5', kind.text)} aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80 p-0">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="size-4 text-muted-foreground" aria-hidden="true" />
          <input
            autoFocus
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('search')}
            aria-label={t('search')}
            className="h-7 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <ul className="max-h-80 overflow-y-auto py-1" aria-busy={files.isLoading}>
          {files.isLoading ? <li className="px-3 py-2 text-sm text-muted-foreground">{t('loading')}</li> : null}
          {files.isError ? <li className="px-3 py-2 text-sm text-destructive">{t('failed')}</li> : null}
          {files.isSuccess && !shown.length ? <li className="px-3 py-2 text-sm text-muted-foreground">{t('none')}</li> : null}
          {shown.map((f) => {
            const current = f.id === currentId;
            return (
              <li key={f.id}>
                <Link
                  href={hrefOf(f.id)}
                  onClick={() => setOpen(false)}
                  aria-current={current ? 'page' : undefined}
                  className={cn('flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-accent', current && 'font-medium')}
                >
                  <kind.icon className={cn('size-4 shrink-0', kind.text)} aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{f.title || t('untitled')}</span>
                  {current ? <Check className="size-4 text-muted-foreground" aria-label={t('open_now')} /> : (
                    <span className="shrink-0 text-xs text-muted-foreground">{relativeTime(f.updated)}</span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
        <Link href={list.href} onClick={() => setOpen(false)} className="block border-t px-3 py-2 text-sm text-primary hover:bg-accent">
          {t(`all_${fileType}`)}
        </Link>
      </PopoverContent>
    </Popover>
  );
}

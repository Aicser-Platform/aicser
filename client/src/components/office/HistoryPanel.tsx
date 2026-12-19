'use client';

import { useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useFormatter, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Eye, RotateCcw, X } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { fetchApi } from '@/utils/api';
import { useFriendlyMessage } from '@/utils/friendlyError';

interface Version {
  id: string;
  version: number;
  source: string;
  summary: string;
  changed_by_name?: string;
  created_at: string | null;
}

/** What a document or deck was before: look at a version, restore it, or keep this one under a name. */
export function HistoryPanel({ fileId, canEdit, before, preview, onRestored, onClose }: Readonly<{
  fileId: string;
  canEdit: boolean;
  /** Saves what is open now, before anything else. */
  before: () => Promise<unknown>;
  preview: (body: Record<string, unknown>) => ReactNode;
  onRestored: () => void;
  onClose: () => void;
}>) {
  const friendlyMessage = useFriendlyMessage();
  const t = useTranslations('office_history');
  const format = useFormatter();
  const qc = useQueryClient();
  const key = ['office-versions', fileId];
  const list = useQuery({ queryKey: key, queryFn: () => fetchApi<{ versions: Version[] }>(`/api/office-files/${fileId}/versions`) });
  const [shown, setShown] = useState<Version | null>(null);
  const body = useQuery({ queryKey: [...key, shown?.id], enabled: shown !== null, queryFn: () => fetchApi<{ body: Record<string, unknown> }>(`/api/office-files/${fileId}/versions/${shown!.id}`) });
  const [name, setName] = useState('');
  const fail = (e: unknown) => toast.error(friendlyMessage(e));

  const keep = async () => {
    try {
      await before();
      await fetchApi(`/api/office-files/${fileId}/versions`, { method: 'POST', body: JSON.stringify({ name: name.trim() }) });
      setName('');
      void qc.invalidateQueries({ queryKey: key });
    } catch (e) {
      fail(e);
    }
  };
  const restore = async (v: Version) => {
    try {
      await before();
      await fetchApi(`/api/office-files/${fileId}/versions/${v.id}/restore`, { method: 'POST' });
      setShown(null);
      void qc.invalidateQueries({ queryKey: key });
      toast.success(t('restored'));
      onRestored();
    } catch (e) {
      fail(e);
    }
  };
  const label = (v: Version) => (v.source === 'named' ? v.summary : v.summary || t('edited'));

  return (
    <aside className="flex h-full min-h-0 flex-col border-l bg-background" aria-label={t('title')}>
      <header className="flex items-center justify-between gap-2 border-b px-3 py-2">
        <h2 className="m-0 text-sm font-medium">{t('title')}</h2>
        <Button size="icon-sm" variant="ghost" aria-label={t('close')} onClick={onClose}><X /></Button>
      </header>
      {canEdit ? (
        <form className="flex gap-2 border-b p-3" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void keep(); }}>
          <Input value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder={t('name')} aria-label={t('name')} className="h-8" />
          <Button type="submit" size="sm" variant="outline" disabled={!name.trim()}>{t('keep')}</Button>
        </form>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {list.isLoading ? <Skeleton className="h-24" /> : null}
        {list.data?.versions.length === 0 ? <Empty description={t('none')} /> : null}
        <ul className="m-0 flex list-none flex-col p-0">
          {(list.data?.versions ?? []).map((v) => (
            <li key={v.id} className="flex items-center gap-1 rounded-md px-2 py-1.5 hover:bg-muted">
              <button type="button" className="min-w-0 flex-1 border-0 bg-transparent p-0 text-left" onClick={() => setShown(v)}>
                <span className="block truncate text-sm">{label(v)}</span>
                <span className="block truncate text-xs text-muted-foreground">{[v.created_at ? format.dateTime(new Date(v.created_at), { dateStyle: 'medium', timeStyle: 'short' }) : null, v.changed_by_name].filter(Boolean).join(' · ')}</span>
              </button>
              <Button size="icon-sm" variant="ghost" aria-label={t('look')} title={t('look')} onClick={() => setShown(v)}><Eye /></Button>
            </li>
          ))}
        </ul>
      </div>
      <Dialog open={shown !== null} onOpenChange={(open) => !open && setShown(null)}>
        <DialogContent className="flex h-[88vh] flex-col sm:max-w-5xl" aria-describedby={undefined}>
          <DialogHeader className="flex-row items-center justify-between gap-3 pr-8">
            <DialogTitle>{shown ? label(shown) : ''}</DialogTitle>
            {canEdit && shown ? <Button size="sm" onClick={() => void restore(shown)}><RotateCcw /> {t('restore')}</Button> : null}
          </DialogHeader>
          <div className="flex min-h-0 flex-1 flex-col overflow-auto">{body.data ? preview(body.data.body) : <Skeleton className="h-full" />}</div>
        </DialogContent>
      </Dialog>
    </aside>
  );
}

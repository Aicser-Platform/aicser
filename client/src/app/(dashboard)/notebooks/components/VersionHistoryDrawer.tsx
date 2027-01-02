'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { notebookService, type NotebookCell, type NotebookVersionSummary } from '@/services/notebookService';
import { notify } from '@/lib/ui/notify';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { plainError } from '@/lib/ui/plainError';

type Change = 'same' | 'changed' | 'removed';

/**
 * A notebook's saved points, newest first. Picking one shows its cells marked against the
 * notebook as it is now; the owner can put it back (which is itself recorded, so it can be undone).
 */
export function VersionHistoryDrawer({
  open, notebookId, current, canRestore, onClose, onRestored,
}: {
  open: boolean;
  notebookId: string;
  current: NotebookCell[];
  canRestore: boolean;
  onClose: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations('notebooks');
  const message = notify;
  const [items, setItems] = useState<NotebookVersionSummary[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [cells, setCells] = useState<NotebookCell[] | null>(null);
  const [restoring, setRestoring] = useState(false);

  useEffect(() => {
    if (!open) return;
    setItems(null);
    setSelected(null);
    setCells(null);
    notebookService.versions(notebookId).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [open, notebookId]);

  useEffect(() => {
    if (!selected) return;
    setCells(null);
    notebookService.version(notebookId, selected).then((v) => setCells(v.cells)).catch(() => setCells([]));
  }, [selected, notebookId]);

  const byId = useMemo(() => new Map(current.map((c) => [c.id, c])), [current]);
  const change = (c: NotebookCell): Change => {
    const now = byId.get(c.id);
    if (!now) return 'removed';
    return now.source === c.source && now.type === c.type ? 'same' : 'changed';
  };
  const addedSince = cells ? current.filter((c) => !cells.some((v) => v.id === c.id)).length : 0;

  const restore = async () => {
    if (!selected) return;
    setRestoring(true);
    try {
      await notebookService.restoreVersion(notebookId, selected);
      message.success(t('version_restored'));
      onRestored();
      onClose();
    } catch (err) {
      message.error(plainError(err, t('version_restore_failed')));
    } finally {
      setRestoring(false);
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-[560px]">
        <SheetHeader className="flex-row items-center justify-between pr-10">
          <SheetTitle className="flex items-center gap-2"><History className="size-4" />{t('version_history')}</SheetTitle>
          {selected && canRestore ? (
            <Button disabled={restoring} onClick={() => void restore()}>
              {restoring ? <Spinner /> : null}
              {t('version_restore')}
            </Button>
          ) : null}
        </SheetHeader>
        <div className="overflow-y-auto px-4 pb-4">
          {items === null ? <Spinner /> : !items.length ? <Empty description={t('version_none')} /> : (
            <div className="nb-history">
              <ul className="nb-history__list m-0 list-none p-0">
                {items.map((v) => (
                  <li key={v.id}>
                    <button
                      type="button"
                      className={`${v.id === selected ? 'nb-history__item nb-history__item--on' : 'nb-history__item'} w-full text-left`}
                      onClick={() => setSelected(v.id)}
                    >
                      <span className="block font-medium">{when(v.updated_at)}</span>
                      <span className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                        <span>{v.is_me ? t('version_by_you') : t('version_by_other')}</span>
                        <span>· {t('version_cells', { n: v.cell_count })}</span>
                        {v.reason !== 'save' ? <Badge variant="secondary">{t(`version_reason_${v.reason}`)}</Badge> : null}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              {selected ? (
                <div className="nb-history__preview">
                  {cells === null ? <Spinner /> : (
                    <>
                      <p className="m-0 text-sm text-muted-foreground">
                        {t('version_compare_note')}
                        {addedSince ? ` ${t('version_added_since', { n: addedSince })}` : ''}
                      </p>
                      {cells.map((c) => {
                        const k = change(c);
                        return (
                          <div key={c.id} className={`nb-history__cell nb-history__cell--${k}`}>
                            <div className="flex items-center gap-1.5">
                              <Badge variant="secondary">{t(`type_${c.type}`)}</Badge>
                              {k !== 'same' ? (
                                <Badge variant={k === 'changed' ? 'warning' : 'destructive'}>{t(`version_${k}`)}</Badge>
                              ) : null}
                            </div>
                            {c.source ? <pre>{c.source}</pre> : null}
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              ) : <p className="m-0 text-sm text-muted-foreground">{t('version_pick')}</p>}
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

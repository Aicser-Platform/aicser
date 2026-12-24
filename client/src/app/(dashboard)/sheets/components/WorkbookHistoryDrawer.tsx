'use client';

import React, { useEffect, useState } from 'react';
import { Eye, History } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { IronCalc, Model } from '@ironcalc/workbook';
import { fromBase64, workbookService, type WorkbookVersionSummary } from '@/services/workbookService';
import { notify } from '@/lib/ui/notify';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { friendlyError } from '@/utils/friendlyError';

/** A workbook's saved points: preview any of them read-only, and (owner) put one back. */
export function WorkbookHistoryDrawer({
  open, workbookId, canRestore, themeVariables, dark, onClose, onRestored,
}: {
  open: boolean;
  workbookId: string;
  canRestore: boolean;
  themeVariables: Record<string, string>;
  /** The app is in dark mode (the editor's stylesheet covers the preview too). */
  dark: boolean;
  onClose: () => void;
  onRestored: () => void;
}) {
  const t = useTranslations('sheets');
  const message = notify;
  const [items, setItems] = useState<WorkbookVersionSummary[] | null>(null);
  const [preview, setPreview] = useState<{ id: string; model: Model; title: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [previewEl, setPreviewEl] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setItems(null);
    workbookService.versions(workbookId).then((r) => setItems(r.items)).catch(() => setItems([]));
  }, [open, workbookId]);

  const show = async (v: WorkbookVersionSummary) => {
    setBusy(v.id);
    try {
      const full = await workbookService.version(workbookId, v.id);
      setPreview({ id: v.id, title: full.title, model: Model.from_bytes(fromBase64(full.doc), 'en') });
    } catch (err) {
      message.error(friendlyError(err, t('load_failed')));
    } finally {
      setBusy(null);
    }
  };

  const restore = async (id: string) => {
    setBusy(id);
    try {
      await workbookService.restoreVersion(workbookId, id);
      message.success(t('version_restored'));
      setPreview(null);
      onRestored();
      onClose();
    } catch (err) {
      message.error(friendlyError(err, t('version_restore_failed')));
    } finally {
      setBusy(null);
    }
  };

  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString() : '');

  return (
    <>
      <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-[440px]">
          <SheetHeader>
            <SheetTitle className="flex items-center gap-2"><History className="size-4" />{t('version_history')}</SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto px-4 pb-4">
            {items === null ? <Spinner /> : !items.length ? <Empty description={t('version_none')} /> : (
              <ul className="m-0 list-none p-0">
                {items.map((v) => (
                  <li key={v.id} className="flex items-start justify-between gap-2 border-b border-border py-3">
                    <div>
                      <p className="m-0 font-medium">{when(v.updated_at)}</p>
                      <div className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
                        <span>{v.is_me ? t('version_by_you') : t('version_by_other')}</span>
                        {v.reason !== 'save' ? <Badge variant="secondary">{t(`version_reason_${v.reason}`)}</Badge> : null}
                      </div>
                    </div>
                    <Button size="sm" variant="outline" disabled={busy === v.id} onClick={() => void show(v)}>
                      {busy === v.id ? <Spinner /> : <Eye />}
                      {t('version_preview')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SheetContent>
      </Sheet>
      <Dialog open={preview !== null} onOpenChange={(next) => { if (!next) setPreview(null); }}>
        <DialogContent className="sm:max-w-[min(1200px,94vw)]">
          <DialogHeader>
            <DialogTitle>{preview?.title}</DialogTitle>
          </DialogHeader>
          {preview ? (
            <div ref={setPreviewEl} className={`wb-preview${dark ? ' wb-grid--dark' : ''}`}>
              {previewEl ? (
                <div className="wb-fill">
                  <IronCalc key={dark ? 'dark' : 'light'} rootContainer={previewEl} model={preview.model} canEdit={false} themeVariables={themeVariables} />
                </div>
              ) : null}
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setPreview(null)}>{t('close')}</Button>
            {canRestore && preview ? (
              <Button disabled={busy === preview.id} onClick={() => void restore(preview.id)}>
                {busy === preview.id ? <Spinner /> : null}
                {t('version_restore')}
              </Button>
            ) : null}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

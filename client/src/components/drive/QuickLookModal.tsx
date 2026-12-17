'use client';

import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Download, ExternalLink, Share2, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { ShareDialog } from '@/components/share/ShareDialog';
import { touchedAt, type DriveFile } from '@/lib/drive/api';
import { KINDS, type DriveKind } from '@/lib/drive/kinds';
import type { ShareKind } from '@/services/shareLinks';
import { KindTile } from './FileViews';
import { relativeTime } from './format';

const SHAREABLE_MAP: Partial<Record<DriveKind, ShareKind>> = {
  chart: 'chart',
  dashboard: 'dashboard',
  doc: 'doc',
  slides: 'slides',
  app: 'app',
};

export function shareKindForDriveFile(file: DriveFile): ShareKind | null {
  return SHAREABLE_MAP[file.type] ?? null;
}

export function buildAskSelectedPrompt(files: DriveFile[]): string {
  if (files.length === 1) {
    const f = files[0];
    return `Analyze "${f.name}" (${KINDS[f.type]?.label ?? f.type}) and summarize its key takeaways, anomalies, and recommended next actions.`;
  }
  const names = files.slice(0, 8).map((f) => `"${f.name}" (${KINDS[f.type]?.label ?? f.type})`).join(', ');
  const extra = files.length > 8 ? ` and ${files.length - 8} more` : '';
  return `Compare and synthesize these ${files.length} files (${names}${extra}): highlight key patterns, discrepancies, and next actions.`;
}

export function QuickLookModal({
  files,
  index,
  locationOf,
  onIndexChange,
  onClose,
  onOpen,
  onDownload,
  onAskAi,
}: Readonly<{
  files: DriveFile[];
  index: number | null;
  locationOf: (f: DriveFile) => string | null;
  onIndexChange: (next: number) => void;
  onClose: () => void;
  onOpen: (f: DriveFile, newTab?: boolean) => void;
  onDownload: (f: DriveFile) => void;
  onAskAi: (files: DriveFile[]) => void;
}>) {
  const t = useTranslations('drive');
  const [shareOpen, setShareOpen] = useState(false);
  const file = index !== null && index >= 0 && index < files.length ? files[index] : null;
  const open = file !== null;
  const shareKind = file ? shareKindForDriveFile(file) : null;

  useEffect(() => {
    if (!open || shareOpen || index === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && index < files.length - 1) {
        e.preventDefault();
        onIndexChange(index + 1);
      } else if (e.key === 'ArrowLeft' && index > 0) {
        e.preventDefault();
        onIndexChange(index - 1);
      } else if (e.key === 'Enter' && file) {
        e.preventDefault();
        onOpen(file);
        onClose();
      } else if (e.key === ' ') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, shareOpen, index, files.length, file, onIndexChange, onOpen, onClose]);

  if (!file) return null;

  const fmt = KINDS[file.type]?.formats[0];
  const loc = locationOf(file);
  const modified = relativeTime(touchedAt(file));

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <div className="flex items-center gap-3 pr-8">
              <KindTile type={file.type} size="lg" />
              <div className="min-w-0 flex-1">
                <DialogTitle className="truncate">{file.name}</DialogTitle>
                <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge variant="secondary">{KINDS[file.type]?.label ?? file.type}</Badge>
                  {loc ? <span>{loc}</span> : null}
                  {modified ? <span>· {modified}</span> : null}
                  <span>· {(index ?? 0) + 1} / {files.length}</span>
                </div>
              </div>
            </div>
          </DialogHeader>

          <div className="rounded-lg border bg-muted/25 p-5">
            {file.detail ? (
              <p className="m-0 text-sm leading-relaxed text-foreground whitespace-pre-wrap">{file.detail}</p>
            ) : (
              <p className="m-0 text-sm text-muted-foreground">{t('quick_look_hint')}</p>
            )}
            <p className="mt-4 mb-0 text-xs text-muted-foreground">{t('quick_look_shortcuts')}</p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon-sm"
                disabled={(index ?? 0) <= 0}
                aria-label={t('prev')}
                onClick={() => index !== null && index > 0 && onIndexChange(index - 1)}
              >
                <ChevronLeft className="size-4" />
              </Button>
              <Button
                variant="outline"
                size="icon-sm"
                disabled={(index ?? 0) >= files.length - 1}
                aria-label={t('next')}
                onClick={() => index !== null && index < files.length - 1 && onIndexChange(index + 1)}
              >
                <ChevronRight className="size-4" />
              </Button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => { onAskAi([file]); onClose(); }}>
                <Sparkles className="size-3.5" />
                {t('ask_ai')}
              </Button>
              {shareKind ? (
                <Button variant="outline" size="sm" onClick={() => setShareOpen(true)}>
                  <Share2 className="size-3.5" />
                  {t('share')}
                </Button>
              ) : null}
              {fmt ? (
                <Button variant="outline" size="sm" onClick={() => onDownload(file)}>
                  <Download className="size-3.5" />
                  {fmt.label}
                </Button>
              ) : null}
              <Button size="sm" onClick={() => { onOpen(file); onClose(); }}>
                <ExternalLink className="size-3.5" />
                {t('open')}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {shareKind ? (
        <ShareDialog
          open={shareOpen}
          onClose={() => setShareOpen(false)}
          kind={shareKind}
          resourceId={file.id}
          title={file.name}
        />
      ) : null}
    </>
  );
}

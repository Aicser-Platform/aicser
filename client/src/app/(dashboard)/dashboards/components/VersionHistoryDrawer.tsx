'use client';

import React, { useEffect, useState } from 'react';
import { Save, Trash2 } from 'lucide-react';
import { useFormatter, useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify as message } from '@/lib/ui/notify';
import { HistoryList } from '@/components/history/HistoryList';
import { useDashboardStore, type DashboardVersion } from '../stores/useDashboardStore';

interface VersionHistoryDrawerProps {
  open: boolean;
  onClose: () => void;
}

export function VersionHistoryDrawer({ open, onClose }: VersionHistoryDrawerProps) {
  const t = useTranslations('asset_history');
  const format = useFormatter();
  const activeDashboardId = useDashboardStore((s) => s.activeDashboardId);
  const versions = useDashboardStore((s) => s.dashboardVersions);
  const isLoadingVersions = useDashboardStore((s) => s.isLoadingVersions);
  const versionsError = useDashboardStore((s) => s.versionsError);
  const loadVersionHistory = useDashboardStore((s) => s.loadVersionHistory);
  const saveVersionSnapshot = useDashboardStore((s) => s.saveVersionSnapshot);
  const restoreVersionSnapshot = useDashboardStore((s) => s.restoreVersionSnapshot);
  const deleteVersionSnapshot = useDashboardStore((s) => s.deleteVersionSnapshot);

  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  useEffect(() => {
    if (open && activeDashboardId) {
      loadVersionHistory(activeDashboardId);
    }
  }, [open, activeDashboardId, loadVersionHistory]);

  const handleSave = async () => {
    const label = snapshotLabel.trim() || new Date().toLocaleString();
    setIsSaving(true);
    try {
      await saveVersionSnapshot(label);
      setSnapshotLabel('');
      message.success(t('snapshot_saved'));
    } catch {
      message.error(t('snapshot_save_failed'));
    } finally {
      setIsSaving(false);
    }
  };

  const handleRestore = async (version: DashboardVersion) => {
    setRestoringId(version.id);
    try {
      await restoreVersionSnapshot(version.id);
      message.success(t('restored'));
      onClose();
    } catch {
      message.error(t('restore_failed'));
    } finally {
      setRestoringId(null);
    }
  };

  const handleDelete = async (version: DashboardVersion) => {
    setDeletingId(version.id);
    try {
      await deleteVersionSnapshot(version.id);
    } catch {
      message.error(t('snapshot_delete_failed'));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent side="right" className="w-[420px] sm:max-w-[420px]">
        <SheetHeader>
          <SheetTitle>{t('title')}</SheetTitle>
        </SheetHeader>
        <AicserUi>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-4">
            <p className="m-0 text-xs text-muted-foreground">{t('snapshot_hint')}</p>
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Save className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  className="h-8 pl-7"
                  placeholder={t('snapshot_label')}
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void handleSave(); }}
                  maxLength={80}
                  disabled={isSaving}
                  aria-label={t('snapshot_label')}
                />
              </div>
              <Button disabled={isSaving} onClick={() => void handleSave()}>
                {isSaving ? <Spinner /> : null}
                {t('snapshot_save')}
              </Button>
            </div>
            {versionsError ? <Alert variant="destructive" title={versionsError} /> : null}
            <HistoryList
              loading={isLoadingVersions && versions.length === 0}
              restoreLabel={t('restore')}
              emptyLabel={t('snapshot_empty')}
              restoringId={restoringId}
              onRestore={(id) => {
                const version = versions.find((v) => v.id === id);
                if (version) void handleRestore(version);
              }}
              entries={versions.map((v) => ({
                id: v.id,
                title: v.label,
                disabled: deletingId === v.id,
                detail: `${format.relativeTime(new Date(v.savedAt))} · ${t('snapshot_charts', { count: v.widgetCount })}`,
                extra: (
                  <ConfirmButton
                    variant="ghost"
                    size="icon-sm"
                    className="text-destructive"
                    aria-label={t('snapshot_delete')}
                    title={t('snapshot_delete')}
                    disabled={deletingId === v.id}
                    confirmation={{ title: t('snapshot_delete_title'), okText: t('snapshot_delete'), danger: true }}
                    onConfirm={() => { void handleDelete(v); }}
                  >
                    {deletingId === v.id ? <Spinner className="size-3.5" /> : <Trash2 />}
                  </ConfirmButton>
                ),
              }))}
            />
          </div>
        </AicserUi>
      </SheetContent>
    </Sheet>
  );
}

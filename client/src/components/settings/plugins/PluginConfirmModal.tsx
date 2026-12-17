'use client';

import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
import { Spinner } from '@/components/aicser-ui/spinner';
import type { PluginStateItem } from '@/services/pluginService';

interface PluginConfirmModalProps {
  plugin: PluginStateItem | null;
  open: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

export const PluginConfirmModal: React.FC<PluginConfirmModalProps> = ({
  plugin,
  open,
  loading = false,
  onConfirm,
  onCancel,
}) => {
  const t = useTranslations('plugins');
  if (!plugin) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onCancel()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <TriangleAlert className="size-4 text-amber-600 dark:text-amber-400" aria-hidden />
            <span>{t('confirm_disable_title', { name: plugin.name })}</span>
          </DialogTitle>
          <DialogDescription className="mt-2 leading-relaxed">{t('confirm_disable_body')}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>
            {t('confirm_disable_cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={loading}
            onClick={onConfirm}
            data-testid="confirm-disable-plugin-btn"
          >
            {loading ? <Spinner /> : null}
            {t('confirm_disable_ok')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/aicser-ui/dialog';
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
  if (!plugin) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="size-4 text-amber-500" />
            <span>Disable {plugin.name}?</span>
          </DialogTitle>
        </DialogHeader>
        <p className="m-0 text-sm leading-relaxed text-muted-foreground">
          Disabling this plug-in will temporarily hide its charts and pause connector queries for your
          organization. Saved dashboards and database configurations will remain completely safe and
          intact.
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={loading}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            data-testid="confirm-disable-plugin-btn"
            disabled={loading}
            onClick={onConfirm}
          >
            {loading ? 'Disabling…' : 'Disable Plug-in'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

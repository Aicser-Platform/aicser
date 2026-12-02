'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { Spinner } from '@/components/aicser-ui/spinner';
import { CREATE_NEW_DASHBOARD_ID } from '@/hooks/useAddChartToDashboard';
import { DashboardLibrarySelect } from '@/app/(dashboard)/dashboards/components/DashboardLibrarySelect';

type AddChartToDashboardModalProps = {
  open: boolean;
  dashboards: Array<{ id: string; label: string }>;
  targetDashboardId: string | null;
  onTargetChange: (id: string) => void;
  creatingNew?: boolean;
  newDashboardName?: string;
  onNewDashboardNameChange?: (name: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  confirmLoading?: boolean;
  subtitle?: string;
  allSourcesCount?: number;
  pinAll?: boolean;
  onPinAllChange?: (val: boolean) => void;
};

export function AddChartToDashboardModal({
  open,
  dashboards,
  targetDashboardId,
  onTargetChange,
  creatingNew = false,
  newDashboardName = '',
  onNewDashboardNameChange,
  onConfirm,
  onCancel,
  confirmLoading,
  subtitle,
  allSourcesCount,
  pinAll = false,
  onPinAllChange,
}: AddChartToDashboardModalProps) {
  const t = useTranslations('chat');
  const common = useTranslations('common');
  const noDashboards = dashboards.length === 0 && !targetDashboardId;
  const showCreateForm =
    creatingNew || targetDashboardId === CREATE_NEW_DASHBOARD_ID;
  const okText = showCreateForm && noDashboards
    ? t('pin_dashboard_create_and_add')
    : t('pin_to_dashboard_confirm');

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('pin_to_dashboard')}</DialogTitle>
        </DialogHeader>
        {noDashboards && !showCreateForm ? (
          <Alert variant="info" title={t('pin_dashboard_no_dashboards')} />
        ) : null}

        {!showCreateForm || !noDashboards ? (
          <DashboardLibrarySelect
            value={
              targetDashboardId === CREATE_NEW_DASHBOARD_ID
                ? CREATE_NEW_DASHBOARD_ID
                : targetDashboardId
            }
            onChange={(id) => onTargetChange(id || CREATE_NEW_DASHBOARD_ID)}
            placeholder={t('pin_dashboard_select')}
            defaultFacet="recent"
            extraOptions={[{ value: CREATE_NEW_DASHBOARD_ID, label: t('pin_dashboard_create_new') }]}
          />
        ) : null}

        {showCreateForm ? (
          <div className="mt-3">
            <Input
              placeholder={t('pin_dashboard_name_placeholder')}
              value={newDashboardName}
              onChange={(e) => onNewDashboardNameChange?.(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') onConfirm(); }}
              maxLength={120}
            />
            <span className="mt-1 block text-right text-xs text-muted-foreground">{newDashboardName.length}/120</span>
          </div>
        ) : null}

        {allSourcesCount && allSourcesCount > 1 ? (
          <div className="mt-3 rounded-md bg-muted/60 px-3 py-2">
            <label className="flex items-center gap-2 font-medium">
              <Checkbox checked={pinAll} onCheckedChange={(v) => onPinAllChange?.(v === true)} />
              <span>{t('pin_all_charts', { count: allSourcesCount })}</span>
            </label>
            <div className="mt-0.5 ml-6 text-xs text-muted-foreground">
              {t('pin_all_charts_help')}
            </div>
          </div>
        ) : null}

        {subtitle ? (
          <p className="mt-3 text-xs text-muted-foreground">{subtitle}</p>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>{common('cancel')}</Button>
          <Button disabled={confirmLoading} onClick={onConfirm}>
            {confirmLoading ? <Spinner /> : null}
            {okText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default AddChartToDashboardModal;

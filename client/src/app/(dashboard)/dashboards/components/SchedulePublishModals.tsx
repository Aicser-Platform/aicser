'use client';

import React from 'react';
import { Pencil, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { formatRuleText, normalizeScheduleType } from '../hooks/useAutomationManager';
import { useDataSources } from '@/hooks/useDataSources';
import { DashboardEmailFields } from './DashboardEmailFields';

interface SchedulePublishModalsProps {
  isAutoSendOpen: boolean;
  setIsAutoSendOpen: (open: boolean) => void;
  isSavingAutoSend: boolean;
  autoSendForm: {
    scheduleAt: any;
    frequency: string;
    recipients: string[];
    subject: string;
    body: string;
    dataSourceId: string | null;
    refreshDataBeforeSend: boolean;
    attachPdfReport?: boolean;
    viewId?: string | null;
    burstParameterId?: string | null;
  };
  setAutoSendForm: (form: any | ((prev: any) => any)) => void;
  handleSaveAutoSend: () => void;
  /** @deprecated recipients are typed straight into the guided form */
  externalRecipientInput?: string;
  setExternalRecipientInput?: (value: string) => void;
  addExternalRecipient?: (email: string) => void;
  isLoadingOrgMembers: boolean;
  orgMemberEmails: string[];
  orgMemberLabelMap: Record<string, string>;
  isAutomationListOpen: boolean;
  setIsAutomationListOpen: (open: boolean) => void;
  isLoadingScheduledEmails: boolean;
  scheduledEmails: any[];
  isDeletingScheduleId: string | null;
  isTogglingScheduleId: string | null;
  handleDeleteSchedule: (id: string) => void;
  openEditAutomationModal: (schedule: any) => void;
  handleToggleScheduleEnabled: (schedule: any, enabled: boolean) => void;
  isEditAutomationOpen: boolean;
  setIsEditAutomationOpen: (open: boolean) => void;
  isSavingEditAutomation: boolean;
  editingAutomationForm: any;
  setEditingAutomationForm: (form: any | ((prev: any) => any)) => void;
  handleUpdateSchedule: (activate: boolean) => void;
  sharedDashboardUrl: string;
  handlePreviewDashboard: () => void;
  handleCopySharedLink: () => void;
}

export const SchedulePublishModals: React.FC<SchedulePublishModalsProps> = ({
  isAutoSendOpen,
  setIsAutoSendOpen,
  isSavingAutoSend,
  autoSendForm,
  setAutoSendForm,
  handleSaveAutoSend,
  isLoadingOrgMembers,
  orgMemberEmails,
  orgMemberLabelMap,
  isAutomationListOpen,
  setIsAutomationListOpen,
  isLoadingScheduledEmails,
  scheduledEmails,
  isDeletingScheduleId,
  isTogglingScheduleId,
  handleDeleteSchedule,
  openEditAutomationModal,
  handleToggleScheduleEnabled,
  isEditAutomationOpen,
  setIsEditAutomationOpen,
  isSavingEditAutomation,
  editingAutomationForm,
  setEditingAutomationForm,
  handleUpdateSchedule,
  sharedDashboardUrl,
  handlePreviewDashboard,
  handleCopySharedLink,
}) => {
  const t = useTranslations('dashboard_tabs');
  const { dataSources } = useDataSources();
  const dataSourceOptions = dataSources.map((ds: { id: string; name: string }) => ({ value: ds.id, label: ds.name }));

  return (
    <>
      <Dialog open={isAutoSendOpen} onOpenChange={(open) => { if (!open) setIsAutoSendOpen(false); }}>
        <DialogContent className="auto-send-modal sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle>{t('schedule_modal_title')}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[calc(100vh-220px)] overflow-y-auto">
            {isAutoSendOpen ? (
              <DashboardEmailFields
                form={autoSendForm}
                setForm={setAutoSendForm}
                orgMemberEmails={orgMemberEmails}
                orgMemberLabelMap={orgMemberLabelMap}
                isLoadingOrgMembers={isLoadingOrgMembers}
                dataSourceOptions={dataSourceOptions}
                sharedDashboardUrl={sharedDashboardUrl}
                onPreview={handlePreviewDashboard}
                onCopyLink={handleCopySharedLink}
              />
            ) : null}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAutoSendOpen(false)}>{t('cancel')}</Button>
            <Button disabled={isSavingAutoSend || autoSendForm.recipients.length === 0} onClick={handleSaveAutoSend}>
              {isSavingAutoSend ? <Spinner /> : null}
              {t('confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={isAutomationListOpen} onOpenChange={(open) => { if (!open) setIsAutomationListOpen(false); }}>
        <DialogContent className="sm:max-w-[720px]">
          <DialogHeader>
            <DialogTitle>{t('schedule_list_title')}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[calc(100vh-220px)] overflow-y-auto">
            {isLoadingScheduledEmails ? (
              <div className="flex justify-center py-5">
                <Spinner />
              </div>
            ) : scheduledEmails.length === 0 ? (
              <Empty title={t('schedule_list_empty')} className="py-5" />
            ) : (
              <div className="flex max-h-[420px] flex-col gap-2.5 overflow-y-auto">
                {scheduledEmails.map((schedule) => (
                  <div key={schedule.id} className="flex items-start justify-between rounded-lg border border-border p-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="mb-1 flex items-center gap-2">
                        <Badge variant={schedule.enabled ? 'default' : 'secondary'}>
                          {normalizeScheduleType(schedule.schedule_type).toUpperCase()}
                        </Badge>
                        {!schedule.enabled && <Badge variant="destructive">{t('schedule_disabled')}</Badge>}
                      </div>
                      <div className="mb-1 text-[13px] font-semibold">{schedule.subject}</div>
                      <div className="mb-1 text-[13px] font-medium">{formatRuleText(schedule)}</div>
                      <div className="mb-1.5 block max-w-full truncate text-xs text-muted-foreground" title={schedule.body}>
                        {schedule.body}
                      </div>
                      <div className="mb-1 text-xs text-muted-foreground">
                        {t('schedule_recipients_count', { count: schedule.to_emails.length })}
                      </div>
                      <div className="mb-1 text-xs text-muted-foreground">
                        {normalizeScheduleType(schedule.schedule_type) === 'once'
                          ? t('schedule_sent_at', {
                              time: schedule.last_send_at
                                ? new Date(schedule.last_send_at).toLocaleString()
                                : t('schedule_pending'),
                            })
                          : t('schedule_next_send', { time: new Date(schedule.next_send_at).toLocaleString() })}
                      </div>
                      <div className="text-[11px] text-muted-foreground">
                        {t('schedule_timezone', { zone: schedule.timezone })}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" variant="outline" onClick={() => openEditAutomationModal(schedule)}>
                        <Pencil />
                        {t('schedule_edit')}
                      </Button>
                      <Switch
                        checked={schedule.enabled}
                        disabled={isTogglingScheduleId === schedule.id}
                        aria-label={t('schedule_enabled')}
                        onCheckedChange={(checked) => handleToggleScheduleEnabled(schedule, checked)}
                      />
                      <ConfirmButton
                        variant="ghost"
                        size="sm"
                        className="text-destructive"
                        disabled={isDeletingScheduleId === schedule.id}
                        confirmation={{
                          title: t('schedule_delete_title'),
                          description: t('schedule_delete_confirm'),
                          okText: t('delete'),
                          cancelText: t('cancel'),
                          danger: true,
                        }}
                        onConfirm={() => handleDeleteSchedule(schedule.id)}
                      >
                        {isDeletingScheduleId === schedule.id ? <Spinner className="size-3.5" /> : <Trash2 />}
                        {t('delete')}
                      </ConfirmButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={isEditAutomationOpen}
        onOpenChange={(open) => {
          if (!open) {
            setIsEditAutomationOpen(false);
            setEditingAutomationForm(null);
          }
        }}
      >
        <DialogContent className="edit-automation-modal sm:max-w-[600px]">
          <DialogHeader>
            <DialogTitle>{t('schedule_edit_title')}</DialogTitle>
          </DialogHeader>
          <div className="max-h-[calc(100vh-220px)] overflow-y-auto">
            {editingAutomationForm && (
              <>
                <DashboardEmailFields
                  form={editingAutomationForm}
                  setForm={(updater) => setEditingAutomationForm((prev: any) => (prev ? updater(prev) : prev))}
                  orgMemberEmails={orgMemberEmails}
                  orgMemberLabelMap={orgMemberLabelMap}
                  isLoadingOrgMembers={isLoadingOrgMembers}
                  dataSourceOptions={dataSourceOptions}
                  sharedDashboardUrl={sharedDashboardUrl}
                  onPreview={handlePreviewDashboard}
                  onCopyLink={handleCopySharedLink}
                />
                <div className="edit-automation-enabled-row mt-3 flex items-center justify-between">
                  <span>{t('schedule_enabled')}</span>
                  <Switch
                    checked={editingAutomationForm.enabled}
                    aria-label={t('schedule_enabled')}
                    onCheckedChange={(checked) =>
                      setEditingAutomationForm((prev: any) => (prev ? { ...prev, enabled: checked } : prev))
                    }
                  />
                </div>
              </>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" disabled={isSavingEditAutomation} onClick={() => handleUpdateSchedule(false)}>
              {isSavingEditAutomation ? <Spinner /> : null}
              {t('schedule_save_only')}
            </Button>
            <Button disabled={isSavingEditAutomation} onClick={() => handleUpdateSchedule(true)}>
              {isSavingEditAutomation ? <Spinner /> : null}
              {t('schedule_save_activate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
};

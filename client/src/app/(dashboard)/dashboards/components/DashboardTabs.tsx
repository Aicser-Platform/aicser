'use client';

import { enterDocumentFullscreen } from '../utils/studioNavigation';
import { fetchApiBlob } from '@/utils/api';
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useDashboardStore, type RuntimeFilter, useCanUndo, useCanRedo, useUndo, useRedo } from '../stores/useDashboardStore';
import { useProjectStore } from '@/stores/useProjectStore';
import PublishToFeedModal from '@/components/Feed/PublishToFeedModal';
import { buildDashboardAutoDescription } from '@/components/Feed/chatFeedDraft';
import {
  Check,
  Compass,
  History,
  Maximize2,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  Sparkles,
  Undo2,
  Users,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import './DashboardTabs.css';
import { VersionHistoryDrawer } from './VersionHistoryDrawer';
import { SchedulePublishModals } from './SchedulePublishModals';
import { DashboardShareMenu } from './DashboardShareMenu';
import { OverflowMenuButton } from './OverflowMenuButton';
import { DashboardCollabCommentsPanel } from './DashboardCollabCommentsPanel';
import { useAutomationManager } from '../hooks/useAutomationManager';
import { exportDashboardCanvas, printDashboardOnly } from '../services/exportDashboardService';
import { useSubscriptionStore } from '@/stores/useSubscriptionStore';
import { shouldApplyWatermark } from '@/utils/watermark';
import { formatApiValidationError } from '@/utils/validationErrorMessage';
import { isPublishOwnerError } from '../utils/dashboardApiErrors';
import type { CollabUser } from '../utils/collaborationTypes';
import {
  buildDashboardFeedPreviewMetadata,
  computeStudioSnapshotFingerprint,
  feedPostUrl,
} from '@/app/(dashboard)/feed/utils/dashboardFeedBridge';
import { buildDashboardSnapshotPayload } from '@/app/(dashboard)/feed/utils/buildFeedSnapshotPayload';
import type { PublishAssetResponse } from '@/services/socialFeedService';
import type { DashboardPageItem } from './DashboardPageTabs';

const PUBLIC_APP_ORIGIN = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ?? '';
const isEnterpriseEdition = ['enterprise', 'ee'].includes(
  (process.env.NEXT_PUBLIC_EDITION || '').toLowerCase()
);

const buildSharedDashboardPath = (dashboardId?: string | null): string => {
  if (!dashboardId) return '/shared/dashboards';
  return `/shared/dashboards?id=${encodeURIComponent(dashboardId)}`;
};

const buildSharedDashboardUrl = (dashboardId?: string | null): string => {
  const path = buildSharedDashboardPath(dashboardId);
  if (typeof window === 'undefined') return path;
  const origin = window.location.origin;
  const isLocalOrigin = /localhost|127\.0\.0\.1/.test(origin);
  const resolvedOrigin = isLocalOrigin ? PUBLIC_APP_ORIGIN : origin;
  return `${resolvedOrigin}${path}`;
};

type DashboardTabsProps = {
  /** Wraps the toolbar's Add button in the Add popover (blocks, saved charts, filters, layouts). */
  renderAddButton?: (button: React.ReactElement) => React.ReactNode;
  /** Colours and layouts, and refreshing the data: menus the page sets up. */
  styleMenu?: React.ReactNode;
  refreshMenu?: React.ReactNode;
  /** Build by describing it (the AI builder in the left rail). */
  onOpenAi?: () => void;
  activePageId?: string | null;
  pages?: DashboardPageItem[];
  runtimeFilters?: RuntimeFilter[];
  /** EE live collaboration — show compact indicator only when other editors are present. */
  collabConnected?: boolean;
  collabPeerCount?: number;
  collabActiveUsers?: CollabUser[];
  /** Saved dashboard comments — toolbar trigger (not fixed on canvas); view and edit mode. */
  collabCommentsOpen?: boolean;
  onCollabCommentsOpenChange?: (open: boolean) => void;
  onCommentPosted?: (body: string, widgetId: string | null) => void;
  selectedWidgetId?: string | null;
  /** Feed snapshot — when set, shows an icon button next to + Add instead of a banner. */
  feedPostId?: string | null;
  snapshotOutdated?: boolean;
  snapshotVersion?: number;
  onUpdateSnapshot?: () => void;
  updatingSnapshot?: boolean;
};

function ToolButton({
  label,
  tip,
  disabled,
  onClick,
  children,
}: {
  label: string;
  tip?: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="icon-only-btn"
          disabled={disabled}
          onClick={onClick}
          aria-label={label}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tip ?? label}</TooltipContent>
    </Tooltip>
  );
}

export const DashboardTabs: React.FC<DashboardTabsProps> = ({
  renderAddButton,
  styleMenu,
  refreshMenu,
  onOpenAi,
  activePageId,
  pages = [],
  runtimeFilters = [],
  collabConnected = false,
  collabPeerCount = 0,
  collabActiveUsers = [],
  collabCommentsOpen = false,
  onCollabCommentsOpenChange,
  onCommentPosted,
  selectedWidgetId = null,
  feedPostId,
  snapshotOutdated = false,
  snapshotVersion,
  onUpdateSnapshot,
  updatingSnapshot = false,
}) => {
  const t = useTranslations('dashboard_tabs');
  const td = useTranslations('dashboards');
  const tp = useTranslations('dashboards_page');
  const {
    dashboards,
    activeDashboardId,
    layout,
    widgets,
    globalFiltersConfig,
    pageFiltersConfig,
    isSaving,
    isFullscreen,
    studioMode,
    setStudioMode,
  } = useDashboardStore();
  const { currentProject, currentProjectId } = useProjectStore();
  const { planType, features, loading: featuresLoading } = useSubscriptionStore();
  const exportBranding = shouldApplyWatermark(planType);

  const activeDashboard = dashboards.find((d) => d.id === activeDashboardId);
  const sharedDashboardUrl = buildSharedDashboardUrl(activeDashboardId);

  const buildShareUrlWithContext = useCallback(() => {
    const base = buildSharedDashboardUrl(activeDashboardId);
    if (typeof window === 'undefined') return base;
    const url = new URL(base, window.location.origin);
    if (activePageId) url.searchParams.set('page', activePageId);
    if (runtimeFilters.length) {
      url.searchParams.set('filters', encodeURIComponent(JSON.stringify(runtimeFilters)));
    }
    return url.pathname + url.search;
  }, [activeDashboardId, activePageId, runtimeFilters]);

  const resolvedOrganizationId =
    currentProject?.organization_id || (currentProject as { organizationId?: string } | null)?.organizationId;
  const resolvedProjectId =
    currentProjectId != null
      ? String(currentProjectId)
      : currentProject?.id != null
        ? String(currentProject.id)
        : undefined;

  const {
    isAutoSendOpen,
    setIsAutoSendOpen,
    isSavingAutoSend,
    autoSendForm,
    setAutoSendForm,
    openAutoSendModal,
    handleSaveAutoSend,
    externalRecipientInput,
    setExternalRecipientInput,
    addExternalRecipient,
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
    isLoadingOrgMembers,
    orgMemberEmails,
    orgMemberLabelMap,
    openAutomationListModal,
  } = useAutomationManager({
    activeDashboardId,
    activeDashboardName: activeDashboard?.name,
    resolvedOrganizationId,
    sharedDashboardUrl,
  });

  const [isPublishOpen, setIsPublishOpen] = useState(false);
  const { updateDashboardMeta } = useDashboardStore();

  const publishAutoDescription = useMemo(
    () => buildDashboardAutoDescription(widgets.map((w) => w.title)),
    [widgets],
  );

  const publishPreviewMetadata = useMemo(() => {
    if (!activeDashboardId || !activeDashboard) return undefined;
    return buildDashboardFeedPreviewMetadata({
      dashboardId: activeDashboardId,
      title: activeDashboard.name,
      description: activeDashboard.description,
      widgets,
      layout,
      globalFilters: globalFiltersConfig,
      pageFilters: pageFiltersConfig,
      pages,
      defaultPageId: activePageId,
    });
  }, [
    activeDashboardId,
    activeDashboard,
    widgets,
    layout,
    globalFiltersConfig,
    pageFiltersConfig,
    pages,
    activePageId,
  ]);

  const publishSnapshotPayload = useMemo(() => {
    if (!activeDashboardId || !activeDashboard) return undefined;
    return buildDashboardSnapshotPayload({
      dashboardId: activeDashboardId,
      title: activeDashboard.name,
      description: activeDashboard.description,
      widgets,
      layout,
      globalFilters: globalFiltersConfig,
      pageFilters: pageFiltersConfig,
      pages: pages.map((p) => ({ id: p.id, name: p.name })),
      runtimeFilters,
      colorPalette: activeDashboard.config?.default_color_palette as string | undefined,
    });
  }, [
    activeDashboardId,
    activeDashboard,
    widgets,
    layout,
    globalFiltersConfig,
    pageFiltersConfig,
    pages,
    runtimeFilters,
  ]);

  const handlePublishSuccess = useCallback(
    async (result: PublishAssetResponse) => {
      // Persist the publication fingerprint so later studio edits can
      // detect a stale feed snapshot. Do not close the modal — the
      // composer success screen (View in feed / Copy link) is the
      // confirmation the author actually sees.
      if (!activeDashboardId || !result.publication_id) return;
      try {
        const fingerprint = computeStudioSnapshotFingerprint({
          widgets,
          layout,
          globalFilters: globalFiltersConfig,
          pageFilters: pageFiltersConfig,
          pages: pages.map((p) => ({ id: p.id, name: p.name })),
        });
        await updateDashboardMeta(activeDashboardId, {
          config: {
            feed_post_id: result.publication_id,
            feed_snapshot_version: result.snapshot_version ?? 1,
            feed_snapshot_fingerprint: fingerprint,
          },
        });
      } catch (err) {
        message.error(formatApiValidationError(err));
      }
    },
    [activeDashboard, activeDashboardId, updateDashboardMeta],
  );

  // Undo / redo
  const canUndo = useCanUndo();
  const canRedo = useCanRedo();
  const undo = useUndo();
  const redo = useRedo();

  // Canvas zoom
  const canvasZoom = useDashboardStore((s) => s.canvasZoom);
  const setCanvasZoom = useDashboardStore((s) => s.setCanvasZoom);
  const [versionHistoryOpen, setVersionHistoryOpen] = useState(false);
  const ZOOM_STEPS = [25, 50, 67, 75, 90, 100, 110, 125, 150, 175, 200];
  const zoomIn  = () => { const next = ZOOM_STEPS.find((z) => z > canvasZoom); if (next) setCanvasZoom(next); };
  const zoomOut = () => { const next = [...ZOOM_STEPS].reverse().find((z) => z < canvasZoom); if (next) setCanvasZoom(next); };

  const isEditMode = studioMode === 'edit' && !isFullscreen;
  const [titleDraft, setTitleDraft] = useState('');
  const [subtitleDraft, setSubtitleDraft] = useState('');
  const [editingTitle, setEditingTitle] = useState(false);
  const [editingSubtitle, setEditingSubtitle] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  useEffect(() => {
    setTitleDraft(activeDashboard?.name || '');
    setSubtitleDraft(activeDashboard?.description || '');
    setEditingTitle(false);
    setEditingSubtitle(false);
  }, [activeDashboard?.id, activeDashboard?.name, activeDashboard?.description]);

  const saveTitle = async () => {
    if (!activeDashboardId) return;
    const name = titleDraft.trim();
    setEditingTitle(false);
    if (!name || name === activeDashboard?.name) return;
    try {
      await updateDashboardMeta(activeDashboardId, { name });
      message.success(t('dashboard_renamed'));
    } catch (err) {
      message.error(
        isPublishOwnerError(err) ? t('published_owner_only') : t('failed_rename_dashboard')
      );
      setTitleDraft(activeDashboard?.name || '');
    }
  };

  const saveSubtitle = async () => {
    if (!activeDashboardId) return;
    const description = subtitleDraft.trim();
    setEditingSubtitle(false);
    if (description === (activeDashboard?.description || '')) return;
    try {
      await updateDashboardMeta(activeDashboardId, { description });
    } catch (err) {
      message.error(
        isPublishOwnerError(err) ? t('published_owner_only') : t('failed_update_subtitle')
      );
      setSubtitleDraft(activeDashboard?.description || '');
    }
  };

  const handlePreviewDashboard = () => {
    if (!activeDashboardId) {
      message.warning(t('select_dashboard_first'));
      return;
    }
    const previewPath = buildShareUrlWithContext();
    window.open(previewPath, '_blank', 'noopener,noreferrer');
  };

  const handleCopySharedLink = async () => {
    if (!activeDashboardId) {
      message.warning(t('select_dashboard_first'));
      return;
    }
    try {
      await navigator.clipboard.writeText(buildShareUrlWithContext());
      message.success(td('share_link_copied'));
    } catch {
      message.error(t('unable_copy_link'));
    }
  };

  const openPublishModal = () => {
    if (!activeDashboardId || !activeDashboard) {
      message.warning(t('select_dashboard_first'));
      return;
    }
    if (widgets.length === 0) {
      message.warning(t('dashboard_needs_widgets'));
      return;
    }
    setIsPublishOpen(true);
  };

  const handleDashboardExport = async (format: string) => {
    if (!activeDashboardId) {
      message.warning(t('select_dashboard_first'));
      return;
    }
    if (exportBusy) return;
    const title = titleDraft.trim() || activeDashboard?.name || 'Dashboard';
    const subtitle = subtitleDraft.trim() || undefined;
    if (format === 'pdf_report') {
      // Paginated document rendered on the server: cover, KPIs, one chart per page.
      const hideReport = message.loading(td('export_preparing_report'), 0);
      setExportBusy(true);
      try {
        const { blob } = await fetchApiBlob(`charts/dashboards/${activeDashboardId}/export`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ dashboard_id: activeDashboardId, format: 'pdf', layout: 'report' }),
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${title.replace(/[\\/:*?"<>|]+/g, '_')} - report.pdf`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 5000);
        message.success(td('toast_export_pdf_ok'));
      } catch (error) {
        message.error(error instanceof Error && error.message ? error.message : td('toast_export_failed'));
      } finally {
        hideReport();
        setExportBusy(false);
      }
      return;
    }
    const isPdf = format === 'pdf';
    const hide = message.loading(isPdf ? td('export_preparing_pdf') : td('export_preparing_png'), 0);
    setExportBusy(true);
    try {
      await exportDashboardCanvas(isPdf ? 'pdf' : 'png', {
        filename: title,
        title,
        subtitle,
        branding: exportBranding,
        // Always respect the user's active light/dark theme
        matchTheme: true,
      });
      message.success(isPdf ? td('toast_export_pdf_ok') : td('toast_export_png_ok'));
    } catch (error) {
      const detail = error instanceof Error ? error.message : td('toast_export_failed');
      message.error(detail);
    } finally {
      hide();
      setExportBusy(false);
    }
  };

  const handleDashboardPrint = () => {
    if (exportBusy) return;
    const title = titleDraft.trim() || activeDashboard?.name || 'Dashboard';
    const subtitle = subtitleDraft.trim() || undefined;
    const hide = message.loading(td('export_preparing_print'), 0);
    setExportBusy(true);
    void printDashboardOnly({
      title,
      subtitle,
      branding: exportBranding,
      matchTheme: true,
    })
      .then(() => message.success(td('toast_export_print_ok')))
      .catch((error) => {
        const detail = error instanceof Error ? error.message : td('toast_export_failed');
        message.error(detail);
      })
      .finally(() => {
        hide();
        setExportBusy(false);
      });
  };

  const toggleFullscreen = () => {
    if (!isFullscreen) {
      enterDocumentFullscreen();
    } else if (document.exitFullscreen) {
      document.exitFullscreen();
    } else if ((document as any).webkitExitFullscreen) {
      (document as any).webkitExitFullscreen();
    } else if ((document as any).msExitFullscreen) {
      (document as any).msExitFullscreen();
    }
  };

  return (
    <AicserUi>
    <div className="dashboard-studio-toolbar">
      <div className="toolbar-left">
        <div className="flex flex-col gap-0 min-w-0 flex-1">
          {isEditMode && editingTitle ? (
            <Input
              className="!px-1 !rounded text-lg font-semibold !h-8"
              value={titleDraft}
              autoFocus
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void saveTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveTitle();
                if (e.key === 'Escape') {
                  setTitleDraft(activeDashboard?.name || '');
                  setEditingTitle(false);
                }
              }}
              placeholder={t('dashboard_title_placeholder')}
            />
          ) : isEditMode ? (
            <button
              type="button"
              className="border-none bg-transparent p-0 m-0 text-lg font-semibold text-text text-left cursor-text truncate max-w-full"
              onClick={() => setEditingTitle(true)}
              title={t('click_edit_title')}
            >
              {activeDashboard?.name || t('dashboard')}
            </button>
          ) : (
            <span className="border-none bg-transparent p-0 m-0 text-lg font-semibold text-text text-left cursor-default truncate max-w-full">
              {activeDashboard?.name || t('dashboard')}
            </span>
          )}

          {isEditMode && editingSubtitle ? (
            <Input
              className="!px-1 !rounded text-xs !h-6 !mt-0.5"
              value={subtitleDraft}
              autoFocus
              onChange={(e) => setSubtitleDraft(e.target.value)}
              onBlur={() => void saveSubtitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveSubtitle();
                if (e.key === 'Escape') {
                  setSubtitleDraft(activeDashboard?.description || '');
                  setEditingSubtitle(false);
                }
              }}
              placeholder={t('subtitle_placeholder')}
            />
          ) : isEditMode ? (
            <button
              type="button"
              className={`border-none bg-transparent p-0 m-0 text-xs text-left cursor-text truncate max-w-full ${subtitleDraft ? 'text-text-secondary' : 'text-text-tertiary italic'}`}
              onClick={() => setEditingSubtitle(true)}
              title={t('click_edit_subtitle')}
            >
              {subtitleDraft || t('subtitle_placeholder')}
            </button>
          ) : subtitleDraft ? (
            <span className="text-xs text-text-secondary truncate max-w-full">{subtitleDraft}</span>
          ) : null}
        </div>
      </div>

      <div className="toolbar-right">
        <div className="toolbar-actions flex items-center gap-2">
          {isSaving && (
            <div className="flex items-center gap-2 text-text-tertiary text-[13px]">
              <Spinner className="size-3.5" />
              <span>{t('saving')}</span>
            </div>
          )}

          {isEditMode && collabConnected && collabPeerCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
              <span
                className="inline-flex items-center gap-1 h-7 px-2 rounded-md text-xs font-medium text-green-700 bg-green-600/15 border border-green-600/30 cursor-default select-none"
                role="status"
                aria-label={`${tp('live_sync')} · ${collabPeerCount + 1} ${tp('editors_online')}`}
              >
                <span className="inline-flex items-center -mr-0.5">
                  {collabActiveUsers.slice(0, 4).map((u) => {
                    const uid = u.user_id || u.id || u.email || 'user';
                    const label = u.username || u.name || u.email || '?';
                    return (
                      <span
                        key={String(uid)}
                        className="inline-flex items-center justify-center w-[18px] h-[18px] -mr-1 rounded-full border border-bg-container text-white text-[10px] font-semibold leading-none"
                        style={{ background: u.color || 'var(--brand)' }}
                        title={label}
                      >
                        {label.charAt(0).toUpperCase()}
                      </span>
                    );
                  })}
                </span>
                <Users className="size-3.5" />
                <span className="leading-none">{collabPeerCount + 1}</span>
              </span>
              </TooltipTrigger>
              <TooltipContent>{`${tp('live_sync')} · ${collabPeerCount + 1} ${tp('editors_online')}`}</TooltipContent>
            </Tooltip>
          )}

          {isEditMode && renderAddButton
            ? renderAddButton(
                <Button variant="outline">
                  <Plus />
                  {td('add_widget')}
                </Button>,
              )
            : null}

          <div className="flex items-center gap-0.5">
            {isEditMode ? (
              <>
                <ToolButton label={t('undo')} tip={t('undo_shortcut')} disabled={!canUndo} onClick={() => undo?.()}>
                  <Undo2 />
                </ToolButton>
                <ToolButton label={t('redo')} tip={t('redo_shortcut')} disabled={!canRedo} onClick={() => redo?.()}>
                  <Redo2 />
                </ToolButton>
              </>
            ) : null}
            {isEditMode && onOpenAi ? (
              <ToolButton label={tp('add_panel_ai')} onClick={onOpenAi}>
                <Sparkles />
              </ToolButton>
            ) : null}
            {styleMenu}
          </div>

          <Button
            variant={isEditMode ? 'default' : 'outline'}
            onClick={() => setStudioMode(isEditMode ? 'view' : 'edit')}
            title={isEditMode ? t('switch_to_view') : t('switch_to_edit')}
          >
            {isEditMode ? <Check /> : <Pencil />}
            {isEditMode ? t('mode_view_action') : t('mode_edit_action')}
          </Button>

          {refreshMenu}

          {feedPostId && (
            <Tooltip>
              <TooltipTrigger asChild>
              {onUpdateSnapshot && snapshotOutdated ? (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  disabled={updatingSnapshot}
                  onClick={onUpdateSnapshot}
                  aria-label={t('update_feed_snapshot')}
                  className="icon-only-btn text-amber-500"
                >
                  {updatingSnapshot ? <Spinner /> : <RefreshCw />}
                </Button>
              ) : (
                <Link href={feedPostUrl(feedPostId)}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={t('view_in_feed')}
                    className="icon-only-btn"
                  >
                    <Compass />
                  </Button>
                </Link>
              )}
              </TooltipTrigger>
              <TooltipContent>
                {snapshotOutdated
                  ? t('snapshot_outdated', { version: snapshotVersion ? `v${snapshotVersion}` : '' })
                  : t('feed_linked', { version: snapshotVersion ? `v${snapshotVersion}` : '' })}
              </TooltipContent>
            </Tooltip>
          )}

          {activeDashboardId && onCollabCommentsOpenChange ? (
            <DashboardCollabCommentsPanel
              variant="toolbar"
              dashboardId={activeDashboardId}
              open={collabCommentsOpen}
              onOpenChange={onCollabCommentsOpenChange}
              selectedWidgetId={isEditMode ? selectedWidgetId : null}
              widgetTitle={(id) => widgets.find((w) => w.id === id)?.title}
              canModerate={isEditMode}
              onCommentPosted={onCommentPosted}
            />
          ) : null}

          <DashboardShareMenu
            dashboardId={activeDashboardId}
            dashboardName={activeDashboard?.name}
            onPreview={handlePreviewDashboard}
            onExport={(format) => void handleDashboardExport(format)}
            onPrint={handleDashboardPrint}
            exportBusy={exportBusy}
            buildShareUrl={buildShareUrlWithContext}
            activePageId={activePageId}
            runtimeFilters={runtimeFilters}
            isEditMode={isEditMode}
            isEnterprise={isEnterpriseEdition}
            canSchedule={
              isEnterpriseEdition &&
              (featuresLoading || !features || Object.keys(features).length === 0
                ? true
                : Boolean(features.scheduled_reports))
            }
            onPublish={openPublishModal}
            onScheduleDelivery={openAutoSendModal}
            onManageSchedules={openAutomationListModal}
            isPublic={Boolean((activeDashboard as { config?: { is_public?: boolean } })?.config?.is_public)}
            onPublicAccessChange={(next) => {
              if (!activeDashboardId) return;
              void updateDashboardMeta(activeDashboardId, {
                config: { is_public: next },
              });
            }}
          />

          <Button
            variant="ghost"
            size="icon"
            className="icon-only-btn"
            onClick={toggleFullscreen}
            title={isFullscreen ? t('exit_full_screen') : t('full_screen')}
            aria-label={isFullscreen ? t('exit_full_screen') : t('full_screen')}
          >
            <Maximize2 />
          </Button>

          {/* Secondary tools: version history (edit mode), zoom (always) */}
          <OverflowMenuButton ariaLabel={t('more_actions')} title={t('more_actions')}>
            {(closeOverflow) => (
              <>
                {isEditMode && (
                  <Button
                    variant="ghost"
                    className="w-full justify-start text-muted-foreground"
                    onClick={() => {
                      setVersionHistoryOpen(true);
                      closeOverflow();
                    }}
                  >
                    <History />
                    {t('version_history')}
                  </Button>
                )}

                <div className="flex items-center justify-between gap-2 px-1 py-1 text-sm text-muted-foreground">
                  <span>{t('zoom')}</span>
                  <div className="flex items-center h-8 rounded-md border bg-card overflow-hidden">
                    <button
                      type="button"
                      className="flex items-center justify-center w-7 h-full text-muted-foreground text-sm transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35 disabled:pointer-events-none"
                      onClick={zoomOut}
                      disabled={canvasZoom <= 25}
                      title={t('zoom_out')}
                      aria-label={t('zoom_out')}
                    >
                      <ZoomOut className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      className="flex items-center justify-center min-w-[42px] h-full border-x text-muted-foreground text-xs font-medium px-1 whitespace-nowrap transition-colors hover:bg-accent hover:text-foreground"
                      onClick={() => setCanvasZoom(100)}
                      title={t('reset_zoom')}
                      aria-label={t('reset_zoom')}
                    >
                      {canvasZoom}%
                    </button>
                    <button
                      type="button"
                      className="flex items-center justify-center w-7 h-full text-muted-foreground text-sm transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35 disabled:pointer-events-none"
                      onClick={zoomIn}
                      disabled={canvasZoom >= 200}
                      title={t('zoom_in')}
                      aria-label={t('zoom_in')}
                    >
                      <ZoomIn className="size-3.5" />
                    </button>
                  </div>
                </div>
              </>
            )}
          </OverflowMenuButton>
        </div>
      </div>

      {/* Feed Modal to Public functions */}
      <PublishToFeedModal
        open={isPublishOpen}
        assetType="dashboard"
        assetId={activeDashboardId || undefined}
        defaultTitle={activeDashboard?.name || t('dashboard')}
        defaultDescription={activeDashboard?.description || publishAutoDescription || ''}
        previewMetadata={publishPreviewMetadata}
        snapshotPayload={publishSnapshotPayload}
        renderMode="snapshot"
        organizationId={resolvedOrganizationId || undefined}
        projectId={resolvedProjectId || undefined}
        modalTitle={t('publish_dashboard_to_feed')}
        captureSelector=".dashboard-container"
        onCancel={() => setIsPublishOpen(false)}
        onSuccess={handlePublishSuccess}
      />

      <SchedulePublishModals
        isAutoSendOpen={isAutoSendOpen}
        setIsAutoSendOpen={setIsAutoSendOpen}
        isSavingAutoSend={isSavingAutoSend}
        autoSendForm={autoSendForm}
        setAutoSendForm={setAutoSendForm}
        handleSaveAutoSend={handleSaveAutoSend}
        externalRecipientInput={externalRecipientInput}
        setExternalRecipientInput={setExternalRecipientInput}
        addExternalRecipient={addExternalRecipient}
        isLoadingOrgMembers={isLoadingOrgMembers}
        orgMemberEmails={orgMemberEmails}
        orgMemberLabelMap={orgMemberLabelMap}
        isAutomationListOpen={isAutomationListOpen}
        setIsAutomationListOpen={setIsAutomationListOpen}
        isLoadingScheduledEmails={isLoadingScheduledEmails}
        scheduledEmails={scheduledEmails}
        isDeletingScheduleId={isDeletingScheduleId}
        isTogglingScheduleId={isTogglingScheduleId}
        handleDeleteSchedule={handleDeleteSchedule}
        openEditAutomationModal={openEditAutomationModal}
        handleToggleScheduleEnabled={handleToggleScheduleEnabled}
        isEditAutomationOpen={isEditAutomationOpen}
        setIsEditAutomationOpen={setIsEditAutomationOpen}
        isSavingEditAutomation={isSavingEditAutomation}
        editingAutomationForm={editingAutomationForm}
        setEditingAutomationForm={setEditingAutomationForm}
        handleUpdateSchedule={handleUpdateSchedule}
        sharedDashboardUrl={sharedDashboardUrl}
        handlePreviewDashboard={handlePreviewDashboard}
        handleCopySharedLink={handleCopySharedLink}
      />

      <VersionHistoryDrawer
        open={versionHistoryOpen}
        onClose={() => setVersionHistoryOpen(false)}
      />
    </div>
    </AicserUi>
  );
};

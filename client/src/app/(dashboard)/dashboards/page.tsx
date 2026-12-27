'use client';

import { readStudioMode } from './utils/studioModeStorage';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { LayoutDashboard, Plus } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { DashboardLibrarySelect } from './components/DashboardLibrarySelect';
import { AppLoadingIndicator } from '@/components/ui/AppLoadingIndicator';
import 'react-grid-layout/css/styles.css';
import 'react-resizable/css/styles.css';
import './DashboardStudio.css';
import { PropertiesPanel } from './Properties/PropertiesPanel';
import DashboardCanvas from './Canvas/DashboardCanvas';
import { DashboardViewerGrid } from './components/viewer/DashboardViewerGrid';
import { DashboardExecutiveBanner } from './components/viewer/DashboardExecutiveBanner';
import { executiveMetaFromConfig, widgetInsightsFromWidgets } from './utils/dashboardExecutiveMeta';
import { useDashboardStore, type WidgetInstance, type LayoutItem, type RuntimeFilter, WidgetType, pushUndoSnapshot } from './stores/useDashboardStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { DashboardTabs } from './components/DashboardTabs';
import { StudioContextBar } from './components/StudioContextBar';
import { DashboardFilterPanel } from './components/DashboardFilterPanel';
import { collectDashboardDataSourceIds } from './utils/collectDashboardDataSourceIds';
import { useDashboardFilterContext } from './hooks/useDashboardFilterContext';
import { useStudioDashboardView } from './hooks/useStudioDashboardView';
import { useCollaboration } from '@/hooks/useCollaboration';
import { useDashboardCollaborationRoom } from './hooks/useCollaborationFeature';
import { DashboardCollabOverlay } from './components/DashboardCollabOverlay';
import { DashboardRemixBanner } from './components/DashboardRemixBanner';
import { remixConfigFromDashboard } from './utils/remixSnapshotHydration';
import {
  feedPostIdFromDashboardConfig,
  computeStudioSnapshotFingerprint,
  isFeedSnapshotOutdated,
} from '@/app/(dashboard)/feed/utils/dashboardFeedBridge';
import { buildDashboardSnapshotPayload } from '@/app/(dashboard)/feed/utils/buildFeedSnapshotPayload';
import { DashboardPaletteProvider } from './widgets/DashboardPaletteContext';
import { isDateRuntimeFilter } from './utils/filterOperators';
import { socialFeedService, uploadFeedThumbnail } from '@/services/socialFeedService';
import { captureElementScreenshot } from '@/utils/captureElementScreenshot';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Permission } from '@/constants/permissions';
import { applyPresetWithScaffolds } from './utils/layoutScaffolds';
import { buildStoryStarterLayout, type StoryStarterId } from './utils/storyStarters';
import { inferPrimaryDataSourceId } from './utils/filterFieldUsage';
import type { DashboardFilter } from '@/types/dashboard';
import { newId } from '@/utils/id';
import { type LayoutPreset } from './components/LayoutPresetsMenu';
import { prefillSlots } from './utils/slotPrefill';
import type { DashboardPageItem } from './components/DashboardPageTabs';
import { chartService, type DashboardTemplate } from './services/chartService';
import { WIDGET_TEMPLATES } from './widgetTemplates';
import { exitDocumentFullscreen } from './utils/studioNavigation';
import { shouldPersistLayoutSync } from './utils/layoutSyncGuard';
import { useChartImportFromChat } from './hooks/useChartImportFromChat';
import { useDataSourceStore } from '@/stores/useDataSourceStore';
import { StudioSidebarRail, type SidebarSection } from './components/StudioSidebar/StudioSidebarRail';
import { StudioSidebarPanel } from './components/StudioSidebar/StudioSidebarPanel';
import { DashboardsSection } from './components/StudioSidebar/sections/DashboardsSection';
import { DataModelingSection } from './components/StudioSidebar/sections/DataModelingSection';
import { AiChatSection } from './components/StudioSidebar/sections/AiChatSection';
import { DashboardPagesPanel, type PageHandlers } from './components/pages/DashboardPagesPanel';
import { DashboardPagesOverview } from './components/pages/DashboardPagesOverview';
import { summarizePages } from './components/pages/pageContents';
import { navigationFromConfig } from './utils/dashboardNavigation';
import { SurfaceInlineAsk } from '@/ee';
import { isInlineAskShortcut, type PendingSurfaceQuestion } from '@/agent/inlineAsk';
import { AddPopover, type LibraryChart } from './components/AddPopover';
import type { CanvasDragItem } from './utils/canvasDrag';
import type { DataModelRelationship } from '@/api/dataModel';
import { RelationshipDetailsPanel } from './components/ERDCanvas/RelationshipDetailsPanel';
import { useDashboardBuildProgress } from './hooks/useDashboardBuildProgress';
import { DashboardBuildLiveBanner } from './components/DashboardBuildLiveBanner';
import { isDashboardLiveBuild } from './utils/dashboardLiveBuildStorage';
type WizardLayoutChoice = 'blank' | 'kpi' | 'executive' | 'template';
import {
  DEFAULT_CHART_PALETTE_ID,
  isKnownChartPalette,
  type ChartPaletteId,
} from './utils/chartPaletteCatalog';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { maxLayoutY, findFreeLayoutPosition } from './utils/layoutSanitize';
import { formatApiValidationError, isValidUuid } from '@/utils/validationErrorMessage';
import { DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { UiText, useUiText } from '@/lib/i18n/uiText';

const isEnterpriseEdition = ['enterprise', 'ee'].includes(
  (process.env.NEXT_PUBLIC_EDITION || '').toLowerCase()
);

/** The user's projects. The list is normally loaded by the project picker, so a page opened
 * straight from a link loads it here from the current organization. */
async function loadedProjects() {
  const store = useProjectStore.getState();
  if (store.projects.length > 0) return store.projects;
  const orgId = useOrganizationStore.getState().currentOrganization?.id;
  if (orgId != null) {
    try {
      await store.loadProjects(orgId);
    } catch {
      /* no list: the caller falls back to opening the link in place */
    }
  }
  return useProjectStore.getState().projects;
}

const generateWidgetId = () =>`w_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

// Redundant WidgetPreview removed - uses widgets/WidgetPreview.tsx via DashboardCanvas

export default function NewDashboardStudio() {
  const uiText = useUiText();
  const t = useTranslations('dashboards_page');
  const searchParams = useSearchParams();
  const requestedDashboardId = searchParams?.get('id');
  const requestedStudioMode = searchParams?.get('mode');
  const fromChatMessageId = searchParams?.get('from_chat');
  const liveBuildParam = searchParams?.get('live') === '1';
  const requestedStudioSection = searchParams?.get('studio_section');
  const requestedStudioSource = searchParams?.get('studio_source');
  const appliedDashboardIdRef = useRef<string | null>(null);
  const dashboards = useDashboardStore((s) => s.dashboards);
  const isLoadingDashboards = useDashboardStore((s) => s.isLoadingDashboards);
  const hasLoadedDashboards = useDashboardStore((s) => s.hasLoadedDashboards);
  const dashboardError = useDashboardStore((s) => s.dashboardError);
  const widgets = useDashboardStore((s) => s.widgets);
  const layout = useDashboardStore((s) => s.layout);
  const applyDashboardNavigation = useDashboardStore((s) => s.applyDashboardNavigation);
  const selectedWidgetId = useDashboardStore((s) => s.selectedWidgetId);
  const isPropertiesCollapsed = useDashboardStore((s) => s.isPropertiesCollapsed);
  const setWidgets = useDashboardStore((s) => s.setWidgets);
  const setLayout = useDashboardStore((s) => s.setLayout);
  const setSelectedWidgetId = useDashboardStore((s) => s.setSelectedWidgetId);
  const setPropertiesCollapsed = useDashboardStore((s) => s.setPropertiesCollapsed);
  const addWidgetToStore = useDashboardStore((s) => s.addWidget);
  const linkWidgetToDashboard = useDashboardStore((s) => s.linkWidgetToDashboard);
  const removeWidgetFromStore = useDashboardStore((s) => s.removeWidget);
  const duplicateWidgetFromStore = useDashboardStore((s) => s.duplicateWidget);
  const addDashboard = useDashboardStore((s) => s.addDashboard);
  const seedDashboardStarterLayout = useDashboardStore((s) => s.seedDashboardStarterLayout);
  const deleteChart = useDashboardStore((s) => s.deleteChart);
  const fetchDashboards = useDashboardStore((s) => s.fetchDashboards);
  const loadDashboardById = useDashboardStore((s) => s.loadDashboardById);
  const setActiveDashboardId = useDashboardStore((s) => s.setActiveDashboardId);
  const updateWidgetFromStore = useDashboardStore((s) => s.updateWidget);
  const updateChartLayout = useDashboardStore((s) => s.updateChartLayout);
  const updateChartAndFetchData = useDashboardStore((s) => s.updateChartAndFetchData);
  const applyDashboardColorPalette = useDashboardStore((s) => s.applyDashboardColorPalette);
  const isFullscreen = useDashboardStore((s) => s.isFullscreen);
  const setIsFullscreenState = useDashboardStore((s) => s.setIsFullscreen);
  const studioMode = useDashboardStore((s) => s.studioMode);
  const setStudioMode = useDashboardStore((s) => s.setStudioMode);
  const isEditMode = studioMode === 'edit' && !isFullscreen;
  const activeDashboardId = useDashboardStore((s) => s.activeDashboardId);
  const createChartAndFetchData = useDashboardStore((s) => s.createChartAndFetchData);
  const bindConsumedRef = useRef(false);

  // Consume Query Editor → dashboard widget bind (sessionStorage bridge).
  // Prefer server-created charts via ?chart= (Visualize modal creates first); this path is fallback.
  useEffect(() => {
    if (bindConsumedRef.current) return;
    if (searchParams?.get('bind_saved_query') !== '1') return;

    // Force edit mode so pin can land
    if (studioMode !== 'edit') {
      setStudioMode('edit');
      return;
    }
    if (isFullscreen) return;

    const requestedId = searchParams?.get('id') || undefined;

    let cancelled = false;
    (async () => {
      // Ensure the target dashboard is active
      if (requestedId && requestedId !== activeDashboardId) {
        try {
          await loadDashboardById(requestedId);
        } catch (err) {
          console.error('Failed to load dashboard for bind:', err);
          message.error(uiText("Could not open the selected dashboard"));
          return;
        }
        return; // wait for next render with activeDashboardId
      }
      if (!activeDashboardId) {
        message.info(uiText("Open or create a dashboard, then visualize again from Query Editor"));
        return;
      }

      const {
        peekSavedQueryBind,
        consumeSavedQueryBind,
        buildChartQueryFromBind,
      } = await import('./utils/queryBindBridge');

      const staged = peekSavedQueryBind();
      if (!staged || cancelled) return;

      // Chart already created in Visualize modal — just select after load, don't recreate
      if (staged.preCreatedChartId) {
        bindConsumedRef.current = true;
        consumeSavedQueryBind();
        const widgetId =
          widgets.find((w) => String(w.chartId) === String(staged.preCreatedChartId))?.id ||
          `widget-${staged.preCreatedChartId}`;
        setSelectedWidgetId(widgetId);
        setPropertiesCollapsed(false);
        message.success(`Added “${staged.name || 'Query chart'}” to this dashboard`);
        return;
      }

      const payload = consumeSavedQueryBind();
      if (!payload || cancelled) return;
      bindConsumedRef.current = true;

      const chartType = (payload.chartType || 'bar') as WidgetType;
      const chartQuery = buildChartQueryFromBind(payload);
      const id = generateWidgetId();
      const pos = findFreeLayoutPosition(layout, { x: 0, y: 0, w: 6, h: chartType === 'stat' ? 4 : 8 });
      const widget: WidgetInstance = {
        id,
        title: payload.name || 'Query chart',
        chartType,
        dataSourceId: payload.dataSourceId,
        chartQuery,
        chartOptions: {
          showLegend: chartType !== 'stat' && chartType !== 'table',
        },
        chartData: payload.chartData as any,
      };

      addWidgetToStore(widget, { i: id, ...pos, pageId: undefined });
      setSelectedWidgetId(id);
      setPropertiesCollapsed(false);

      try {
        await createChartAndFetchData({
          ...widget,
          lastFetchedQueryHash: undefined,
        });
        message.success(`Added “${widget.title}” to this dashboard`);
      } catch (err) {
        console.error('createChartAndFetchData after bind failed:', err);
        message.warning(uiText("Widget added locally — click Apply Changes if data does not load"));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    searchParams,
    studioMode,
    isFullscreen,
    activeDashboardId,
    layout,
    widgets,
    loadDashboardById,
    setStudioMode,
    addWidgetToStore,
    setSelectedWidgetId,
    setPropertiesCollapsed,
    createChartAndFetchData,
  ]);

  // When Visualize (or chat pin) deep-links with ?chart=, reload that dashboard's
  // charts if the widget is missing from a stale in-memory list.
  const requestedChartId = searchParams?.get('chart');
  const chartRefreshAttemptedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!requestedChartId || !hasLoadedDashboards) return;
    const present = widgets.some((w) => String(w.chartId) === String(requestedChartId));
    if (present) return;
    const dashId = requestedDashboardId || activeDashboardId;
    if (!dashId) return;
    if (chartRefreshAttemptedRef.current === requestedChartId) return;
    chartRefreshAttemptedRef.current = requestedChartId;
    void loadDashboardById(String(dashId));
  }, [
    requestedChartId,
    requestedDashboardId,
    activeDashboardId,
    hasLoadedDashboards,
    widgets,
    loadDashboardById,
  ]);

  const liveBuildDashboardId = requestedDashboardId || activeDashboardId;
  const liveBuildEnabled =
    Boolean(liveBuildDashboardId) &&
    (liveBuildParam || isDashboardLiveBuild(liveBuildDashboardId || ''));
  const {
    progress: buildProgress,
    isConnected: isBuildLiveConnected,
    transport: buildTransport,
    isBuilding,
    hasNewWidgets,
  } = useDashboardBuildProgress(liveBuildDashboardId, liveBuildEnabled);

  useEffect(() => {
    if (!hasNewWidgets || !liveBuildDashboardId) return;
    void fetchDashboards();
  }, [hasNewWidgets, liveBuildDashboardId, fetchDashboards]);

  // Phones open a dashboard to read it (as Power BI / Tableau mobile do): the editor's desktop
  // grid doesn't fit a phone. Once per dashboard, so choosing Edit on a phone still sticks.
  const phoneViewAppliedRef = React.useRef<string | null>(null);
  // A link's mode (and opening from chat) sets where the dashboard starts, once. Re-applying it on
  // every mode change undid the Edit button, so dashboards opened from chat could never be edited.
  const linkModeAppliedRef = React.useRef<string | null>(null);
  const readingDefaultRef = React.useRef<string | null>(null);
  useEffect(() => {
    if (!activeDashboardId) return;
    const isPhone = typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches;
    const phoneDefault = isPhone && phoneViewAppliedRef.current !== activeDashboardId ? 'view' : null;
    if (isPhone) phoneViewAppliedRef.current = activeDashboardId;
    // Opening a dashboard is for reading it (as in Looker, Power BI and Figma): once its charts are
    // in, it shows in view mode unless the person chose a mode for it before. Not saved as their
    // choice, and new dashboards are marked "editing" when created, so building is never interrupted.
    if (!readStudioMode(activeDashboardId) && widgets.length > 0 && readingDefaultRef.current !== activeDashboardId
        && !requestedStudioMode && !fromChatMessageId) {
      readingDefaultRef.current = activeDashboardId;
      if (studioMode !== 'view') useDashboardStore.setState({ studioMode: 'view', selectedWidgetId: null, isPropertiesCollapsed: true });
    }
    const requestedMode =
      requestedStudioMode === 'edit' || requestedStudioMode === 'view'
        ? requestedStudioMode
        : fromChatMessageId
          ? 'view'
          : phoneDefault;
    const linkKey = `${activeDashboardId}:${requestedMode}`;
    if (requestedMode && linkModeAppliedRef.current !== linkKey) {
      linkModeAppliedRef.current = linkKey;
      if (studioMode !== requestedMode) setStudioMode(requestedMode);
    }
  }, [activeDashboardId, fromChatMessageId, requestedStudioMode, setStudioMode, studioMode, widgets.length]);

  const collabRoomId = useDashboardCollaborationRoom(activeDashboardId, isEditMode);
  const {
    connected: collabConnected,
    peerCount: collabPeers,
    activeUsers: collabActiveUsers,
    peerCursors: collabPeerCursors,
    emitCursorMove: collabEmitCursorMove,
    emitWidgetEditing,
    peerEditingWidgetId,
    selfUserId: collabSelfUserId,
  } = useCollaboration(collabRoomId);

  // Notifications link here with ?comments=open.
  const [collabCommentsOpen, setCollabCommentsOpen] = useState(searchParams?.get('comments') === 'open');
  const requestedComments = searchParams?.get('comments');
  useEffect(() => {
    if (requestedComments === 'open') setCollabCommentsOpen(true);
  }, [requestedComments, requestedDashboardId]);

  const currentProjectId = useProjectStore((state) => state.currentProjectId);
  const router = useRouter();
  const [projectWaitTimedOut, setProjectWaitTimedOut] = useState(false);
  useEffect(() => {
    if (!(isEnterpriseEdition && !currentProjectId)) {
      setProjectWaitTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => setProjectWaitTimedOut(true), 8000);
    return () => window.clearTimeout(timer);
  }, [currentProjectId]);
  const td = useTranslations('dashboards');
  const tAsk = useTranslations('surface_copilot');
  const filterCtx = useDashboardFilterContext(currentProjectId);
  const { handleRuntimeFiltersChange, runRefresh } = filterCtx;
  const handleToolbarRuntimeFiltersChange = useCallback(
    (nextFilters: RuntimeFilter[]) => {
      handleRuntimeFiltersChange(nextFilters);
      window.setTimeout(() => {
        void runRefresh(undefined, { silent: true });
      }, 0);
    },
    [handleRuntimeFiltersChange, runRefresh],
  );
  const handleToolbarClearFilters = useCallback(() => {
    handleToolbarRuntimeFiltersChange([]);
  }, [handleToolbarRuntimeFiltersChange]);

  const activeDashboard = useDashboardStore((s) =>
    s.dashboards.find((d) => d.id === s.activeDashboardId),
  );
  // AI-generated dashboards can carry a key_insight/story_arc on their config
  // plus per-widget insight subtitles -- previously only ever rendered in
  // DashboardViewerShell (shared link / embed / publish), never here, so a
  // dashboard built or normally viewed in-app never showed this and it only
  // ever appeared as a surprise once shared or exported. Same data, same
  // component, just also wired into the studio's own read-only view mode.
  const executiveMeta = useMemo(
    () => executiveMetaFromConfig(activeDashboard?.config as Record<string, unknown> | undefined),
    [activeDashboard?.config],
  );
  const linkedFeedPostId = feedPostIdFromDashboardConfig(
    activeDashboard?.config as Record<string, unknown> | undefined,
  );
  const remixSource = remixConfigFromDashboard(
    activeDashboard?.config as Record<string, unknown> | undefined,
  );
  const linkedFeedSnapshotVersion = Number(
    (activeDashboard?.config as Record<string, unknown> | undefined)?.feed_snapshot_version ?? 0,
  );
  const [updatingFeedSnapshot, setUpdatingFeedSnapshot] = useState(false);

  const feedSnapshotOutdated = useMemo(
    () =>
      linkedFeedPostId
        ? isFeedSnapshotOutdated({
            config: activeDashboard?.config as Record<string, unknown> | undefined,
            widgets: filterCtx.pageWidgets,
            layout: filterCtx.pageLayout,
            globalFilters: filterCtx.globalFiltersConfig,
            pageFilters: filterCtx.pageFiltersConfig,
            pages: filterCtx.pages.map((p) => ({ id: p.id, name: p.name })),
          })
        : false,
    [
      linkedFeedPostId,
      activeDashboard?.config,
      filterCtx.pageWidgets,
      filterCtx.pageLayout,
      filterCtx.globalFiltersConfig,
      filterCtx.pageFiltersConfig,
      filterCtx.pages,
    ],
  );

  const handleUpdateFeedSnapshot = useCallback(async () => {
    if (!linkedFeedPostId || !activeDashboardId || !activeDashboard) return;
    setUpdatingFeedSnapshot(true);
    try {
      const snapshotPayload = buildDashboardSnapshotPayload({
        dashboardId: activeDashboardId,
        title: activeDashboard.name,
        description: activeDashboard.description,
        widgets: filterCtx.pageWidgets,
        layout: filterCtx.pageLayout,
        globalFilters: filterCtx.globalFiltersConfig,
        pageFilters: filterCtx.pageFiltersConfig,
        pages: filterCtx.pages.map((p) => ({ id: p.id, name: p.name })),
        runtimeFilters: filterCtx.runtimeFilters,
        colorPalette: activeDashboard.config?.default_color_palette as string | undefined,
      });
      const fingerprint = computeStudioSnapshotFingerprint({
        widgets: filterCtx.pageWidgets,
        layout: filterCtx.pageLayout,
        globalFilters: filterCtx.globalFiltersConfig,
        pageFilters: filterCtx.pageFiltersConfig,
        pages: filterCtx.pages.map((p) => ({ id: p.id, name: p.name })),
      });
      // Best-effort thumbnail re-capture — never blocks the snapshot update;
      // a missing thumbnail just leaves the previous one in place.
      let thumbnailUrl: string | undefined;
      const screenshot = await captureElementScreenshot('.dashboard-container', {
        toggleClassName: 'dashboard-export-light',
      });
      if (screenshot) {
        thumbnailUrl = (await uploadFeedThumbnail(screenshot)) ?? undefined;
      } else {
        message.warning(td('feed_snapshot_thumbnail_failed'));
      }

      const result = await socialFeedService.updatePublicationSnapshot(linkedFeedPostId, {
        snapshot_payload: snapshotPayload as unknown as Record<string, unknown>,
        title: activeDashboard.name,
        description: activeDashboard.description,
        thumbnail_url: thumbnailUrl,
      });
      await useDashboardStore.getState().updateDashboardMeta(activeDashboardId, {
        config: {
          feed_snapshot_version: result.snapshot_version ?? linkedFeedSnapshotVersion + 1,
          feed_snapshot_fingerprint: fingerprint,
        },
      });
      message.success(td('feed_snapshot_updated'));
    } catch (err) {
      message.error(formatApiValidationError(err));
    } finally {
      setUpdatingFeedSnapshot(false);
    }
  }, [
    linkedFeedPostId,
    activeDashboardId,
    activeDashboard,
    filterCtx.pageWidgets,
    filterCtx.pageLayout,
    filterCtx.globalFiltersConfig,
    filterCtx.pageFiltersConfig,
    filterCtx.pages,
    filterCtx.runtimeFilters,
    linkedFeedSnapshotVersion,
    td,
  ]);

  const handleCommentPosted = useCallback(
    (text: string, widgetId: string | null) => {
      if (!linkedFeedPostId || !text.trim()) return;
      const feedBody = widgetId ? `[Widget] ${text.trim()}` : text.trim();
      void socialFeedService.addComment(linkedFeedPostId, feedBody).catch(() => {
        /* the dashboard comment is saved; mirroring to the feed post is best-effort */
      });
    },
    [linkedFeedPostId],
  );

  const studioDefaultPageId =
    filterCtx.defaultPageIdRef.current ?? filterCtx.pages[0]?.id ?? null;

  const studioView = useStudioDashboardView({
    pages: filterCtx.pages,
    activePageId: filterCtx.activePageId,
    defaultPageId: studioDefaultPageId,
  });

  const dashboardDataSourceIds = useMemo(
    () => collectDashboardDataSourceIds(filterCtx.pageWidgets, filterCtx.combinedFiltersConfig),
    [filterCtx.pageWidgets, filterCtx.combinedFiltersConfig],
  );

  const widgetInsights = useMemo(
    () => widgetInsightsFromWidgets(studioView.visibleWidgets),
    [studioView.visibleWidgets],
  );

  useEffect(() => {
    if (!isEditMode && filterCtx.combinedFiltersConfig.length > 0) {
      filterCtx.setFiltersPanelOpen(true);
    }
  }, [isEditMode, filterCtx.combinedFiltersConfig.length, filterCtx.setFiltersPanelOpen]);

  const chartImport = useChartImportFromChat();
  const [mounted, setMounted] = useState(false);

  const [sidebarSection, setSidebarSection] = useState<SidebarSection | null>(() => {
    if (typeof window === 'undefined') return null;
    try {
      const saved = localStorage.getItem('studio_sidebar_state');
      if (saved) {
        const { section, open } = JSON.parse(saved) as { section: SidebarSection | 'data'; open: boolean };
        if (!open) return null;
        // Data Modeling (and the old Data tab) fills the page and hides the board: coming back to
        // Dashboards opens the board with the dashboard list, not last visit's join diagram.
        // Links that ask for modeling (?studio_section=modeling) still open it.
        if (section === 'data' || section === 'modeling') return 'dashboards';
        return (section as string) === 'charts' ? null : section;
      }
    } catch {
      // ignore parse errors
    }
    return null;
  });

  const handleSidebarSectionChange = useCallback((section: SidebarSection | null) => {
    setSidebarSection(section);
    // Ask overlays the board (absolute). Collapsing properties still animates the
    // canvas width and react-grid-layout restacks widgets — leave the board width alone.
    try {
      localStorage.setItem(
        'studio_sidebar_state',
        JSON.stringify({ section, open: section !== null }),
      );
    } catch {
      // ignore storage errors
    }
  }, []);
  const [selectedRelationship, setSelectedRelationship] = useState<DataModelRelationship | null>(null);
  // The toolbar's Add popover (the empty board's button opens the same one).
  const [addPanelOpen, setAddPanelOpen] = useState(false);

  // Deep link into a specific sidebar section + data source, e.g. Semantic
  // Studio's Entity Graph tab links here (?studio_section=modeling&studio_source=<id>)
  // instead of duplicating the relationship canvas on its own page.
  const selectDataSourceForDeepLink = useDataSourceStore((s) => s.select);
  useEffect(() => {
    // Older links used "data" for the section now called Data Modeling.
    if (requestedStudioSection === 'modeling' || requestedStudioSection === 'data') {
      handleSidebarSectionChange('modeling');
    }
    if (requestedStudioSource) {
      selectDataSourceForDeepLink(requestedStudioSource);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestedStudioSection, requestedStudioSource]);

  const [sampleTemplates, setSampleTemplates] = useState<DashboardTemplate[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [creatingTemplateId, setCreatingTemplateId] = useState<string | null>(null);
  const [creatingDashboard, setCreatingDashboard] = useState(false);
  const dashboardColorPalette = useDashboardStore((s) => {
    const dash = s.dashboards.find((d) => d.id === s.activeDashboardId);
    const fromConfig = dash?.config?.default_color_palette as ChartPaletteId | undefined;
    return fromConfig && isKnownChartPalette(fromConfig) ? fromConfig : DEFAULT_CHART_PALETTE_ID;
  });

  const handleWizardCreateWithLayout = useCallback(
    async (name: string, layout: WizardLayoutChoice) => {
      setCreatingDashboard(true);
      try {
        await addDashboard(name);
        // A new dashboard is for building on: show its board, not a full-page panel.
        setSidebarSection((cur) => (cur === 'modeling' ? 'dashboards' : cur));
        if (layout === 'kpi' || layout === 'executive') {
          await seedDashboardStarterLayout(layout, filterCtx.activePageId);
        }
        message.success(t('dashboard_created_success'));
      } catch (err) {
        message.error(formatApiValidationError(err));
        throw err;
      } finally {
        setCreatingDashboard(false);
      }
    },
    [addDashboard, seedDashboardStarterLayout, filterCtx.activePageId, t]
  );

  useEffect(() => {
    setMounted(true);
    void exitDocumentFullscreen();
    setIsFullscreenState(false);

    const content = document.querySelector('.ant-layout-content');
    content?.classList.add('dashboard-studio-layout');
    if (content instanceof HTMLElement) content.scrollTop = 0;
    window.scrollTo(0, 0);

    return () => {
      content?.classList.remove('dashboard-studio-layout');
    };
  }, [setIsFullscreenState]);

  // Fetch dashboards when mounted and project changes
  useEffect(() => {
    if (mounted && (!isEnterpriseEdition || currentProjectId)) {
      appliedDashboardIdRef.current = null;
      fetchDashboards();
    }
  }, [mounted, currentProjectId, fetchDashboards]);

  // The address names the open dashboard (a new one included), so it can be shared, bookmarked and
  // reopened. Waits while a link is still opening its own dashboard.
  useEffect(() => {
    if (!hasLoadedDashboards || !activeDashboardId) return;
    if (requestedDashboardId && appliedDashboardIdRef.current !== requestedDashboardId) return;
    if (String(requestedDashboardId ?? '') === String(activeDashboardId)) return;
    const params = new URLSearchParams(searchParams?.toString() ?? '');
    params.set('id', String(activeDashboardId));
    appliedDashboardIdRef.current = String(activeDashboardId);
    router.replace(`/dashboards?${params.toString()}`, { scroll: false });
  }, [hasLoadedDashboards, activeDashboardId, requestedDashboardId, searchParams, router]);

  // Restore dashboard from URL after list loads (e.g. returning from preview,
  // or opening a chat-generated dashboard via deep link).
  // When ?chart= is present, force loadDashboardById so a just-pinned widget appears.
  useEffect(() => {
    if (!hasLoadedDashboards || !requestedDashboardId) return;
    if (appliedDashboardIdRef.current === requestedDashboardId) return;
    appliedDashboardIdRef.current = requestedDashboardId;
    const chartDeepLink = Boolean(requestedChartId);
    const match = dashboards.find((d) => String(d.id) === String(requestedDashboardId));
    if (match && !chartDeepLink) {
      if (String(activeDashboardId) !== String(requestedDashboardId)) {
        setActiveDashboardId(requestedDashboardId);
      }
      return;
    }
    void (async () => {
      // A link to a dashboard in another project opens it in that project (Slack / Notion
      // switch workspace on a link) — never under the wrong project's name, data and filters.
      if (isEnterpriseEdition) {
        try {
          const info = (await chartService.getDashboard(requestedDashboardId)) as { project_id?: string | null };
          const pid = info?.project_id ? String(info.project_id) : null;
          const { currentProjectId: current, selectProject } = useProjectStore.getState();
          if (pid && pid !== String(current ?? '')) {
            // On a fresh page load the project list is still loading when the link is handled.
            const projects = await loadedProjects();
            const target = projects.find((p) => String(p.id) === pid);
            if (target) {
              appliedDashboardIdRef.current = null;
              selectProject(target);
              message.info(t('switched_project', { name: target.name }));
              return; // the dashboard list reloads for that project and this effect opens it
            }
          }
        } catch {
          /* fall through: loading reports not-found / no access */
        }
      }
      const loaded = await loadDashboardById(requestedDashboardId);
      if (!loaded) message.warning(t('dashboard_not_found'));
    })();
  }, [
    hasLoadedDashboards,
    requestedDashboardId,
    requestedChartId,
    dashboards,
    activeDashboardId,
    setActiveDashboardId,
    loadDashboardById,
    t,
  ]);

  // Load sample dashboard templates for empty-state onboarding.
  useEffect(() => {
    let cancelled = false;

    const loadTemplates = async () => {
      if (!mounted || dashboards.length > 0) return;
      setIsLoadingTemplates(true);
      try {
        const templates = await chartService.getDashboardTemplates();
        if (!cancelled) {
          setSampleTemplates(templates);
        }
      } catch (error) {
        if (!cancelled) {
          setSampleTemplates([]);
          message.error(uiText("Unable to load sample dashboards right now. Please refresh and try again."));
        }
        console.error('Failed to load dashboard templates:', error);
      } finally {
        if (!cancelled) {
          setIsLoadingTemplates(false);
        }
      }
    };

    loadTemplates();
    return () => {
      cancelled = true;
    };
  }, [mounted, dashboards.length]);

  const handleDashboardColorPaletteChange = useCallback(
    async (paletteId: ChartPaletteId) => {
      try {
        await applyDashboardColorPalette(paletteId);
        message.success(td('palette_applied_success'));
      } catch (err) {
        message.error(formatApiValidationError(err));
      }
    },
    [applyDashboardColorPalette, td],
  );

  useEffect(() => {
    if (!isEditMode || !selectedWidgetId) {
      emitWidgetEditing?.(null);
      return;
    }
    emitWidgetEditing?.(selectedWidgetId);
  }, [isEditMode, selectedWidgetId, emitWidgetEditing]);

  useEffect(() => {
    // Skip while Ask is open: panel width settle + scrollIntoView fought the grid.
    if (!isEditMode || !selectedWidgetId || isPropertiesCollapsed || sidebarSection === 'ai') return;
    const timer = window.setTimeout(() => {
      const el = document.querySelector(
        `.studio-canvas-scroll [data-widget-id="${CSS.escape(selectedWidgetId)}"]`,
      ) as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [isEditMode, selectedWidgetId, isPropertiesCollapsed, sidebarSection]);

  // Handle browser fullscreen change
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreenState(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, [setIsFullscreenState]);

  const onUpdateWidget = async (id: string, updates: any) => {
    // Optimistic UI update
    updateWidgetFromStore(id, updates);

    // Persist if widget has chartId (backend connected)
    const widget = widgets.find((w) => w.id === id);
    if (widget?.chartId) {
      try {
        // This will persist AND re-fetch data (overkill for title but ensures consistency)
        await updateChartAndFetchData(id, updates);
      } catch (err) {
        console.error('Failed to save widget updates:', err);
        // Silent fail for title update usually, but maybe show error if critical
      }
    }
  };

  const addWidget = async (
    template: (typeof WIDGET_TEMPLATES)[number],
    dropPosition?: { x: number; y: number },
  ) => {
    const instanceId = generateWidgetId();

    const isPieChart = template.type === 'pie' || template.type === 'donut';
    const isTextWidget = template.type === 'text';
    const isSlicerWidget = template.type === 'slicer';
    const isFilterWidget = template.type === 'filter';
    const isDividerWidget = template.type === 'divider';
    const isImageWidget = template.type === 'image';
    const isStatWidget = template.type === 'stat';
    const isNonDataWidget = isTextWidget || isSlicerWidget || isFilterWidget || isDividerWidget || isImageWidget;

    let defaultChartOptions;
    let defaultChartQuery: WidgetInstance['chartQuery'];

    if (isTextWidget) {
      defaultChartOptions = {
        content: '',
        fontSize: 14,
        fontWeight: 400,
        color: 'inherit',
        textAlign: 'left',
      };
      defaultChartQuery = {};
    } else if (isSlicerWidget) {
      defaultChartOptions = { slicerLabel: template.name };
      defaultChartQuery = { mode: 'single' as const };
    } else if (isFilterWidget) {
      defaultChartOptions = { slicerLabel: template.name };
      defaultChartQuery = { mode: 'multi' as const };
    } else if (isDividerWidget) {
      defaultChartOptions = { sectionTitle: '', uppercase: true };
      defaultChartQuery = {};
    } else if (isImageWidget) {
      defaultChartOptions = { imageUrl: '', objectFit: 'contain' };
      defaultChartQuery = {};
    } else if (isPieChart) {
      defaultChartOptions = {
        showLegend: true,
        showDataLabel: false,
        innerRadius: template.type === 'donut' ? 40 : 0,
      };
    } else if (template.type === 'gauge') {
      defaultChartOptions = { gaugeMin: 0, gaugeMax: 100, showLegend: false };
    } else if (isStatWidget) {
      defaultChartOptions = {
        format: 'number',
        fontSize: 32,
        layout: 'default',
        showSparkline: false,
      };
      defaultChartQuery = { yMetric: 'count', yMetrics: [], sortBy: 'x' };
    } else {
      defaultChartOptions = {
        showLegend: true,
        showDataLabel: false,
        showGridline: true,
        showAxis: true,
      };
    }

    const newWidget: WidgetInstance = {
      id: instanceId,
      dataSourceId: undefined,
      chartQuery: defaultChartQuery,
      chartType: template.type as WidgetType,
      title: isTextWidget || isDividerWidget ? '' : template.name,
      chartOptions: defaultChartOptions,
    };

    const scopedLayout = filterCtx.pageLayout.length ? filterCtx.pageLayout : layout;
    const slot = findFreeLayoutPosition(
      scopedLayout,
      {
        x: dropPosition?.x ?? 0,
        y: dropPosition?.y ?? maxLayoutY(scopedLayout),
        w: template.defaultSize.w,
        h: template.defaultSize.h,
      },
      12,
    );

    const nextLayoutItem: LayoutItem = {
      i: instanceId,
      ...slot,
      ...(filterCtx.activePageId ? { pageId: filterCtx.activePageId } : {}),
    };

    addWidgetToStore(newWidget, nextLayoutItem);

    if (isNonDataWidget) {
      useDashboardStore.getState().createChartAndFetchData(newWidget);
    }

    setSelectedWidgetId(instanceId);
    // Properties opens on explicit widget click / Configure — not on drop/add.
  };

  const removeWidget = async (id: string) => {
    const widget = widgets.find((w) => w.id === id);

    // Close properties panel if deleting the selected widget
    if (selectedWidgetId === id) {
      setSelectedWidgetId(null);
      setPropertiesCollapsed(true);
    }

    // Delete from backend if it has a chartId
    if (widget?.chartId) {
      try {
        await deleteChart(id);
        message.success(t('chart_deleted_success'));
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : t('failed_delete_chart');
        console.error('Failed to delete chart:', error);
        message.error(errorMsg);
        // Still remove from UI to prevent orphaned widgets
        removeWidgetFromStore(id);
      }
    } else {
      removeWidgetFromStore(id);
    }
  };

  const duplicateWidget = async (id: string) => {
    try {
      duplicateWidgetFromStore(id);
      message.success(t('widget_duplicated_success'));
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : t('failed_duplicate_widget');
      console.error('Failed to duplicate widget:', error);
      message.error(errorMsg);
    }
  };

  // ⌘J on a selected widget (edit mode): a one-line question about it, answered in the AI section.
  const [inlineAskWidget, setInlineAskWidget] = useState<string | null>(null);
  const [pendingAiQuestion, setPendingAiQuestion] = useState<PendingSurfaceQuestion | null>(null);
  useEffect(() => {
    if (!isEnterpriseEdition) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isInlineAskShortcut(e) || !isEditMode || !selectedWidgetId) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable="true"], .ant-modal, .surface-inline-ask')) return;
      e.preventDefault();
      setInlineAskWidget(selectedWidgetId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isEditMode, selectedWidgetId]);

  const selectedWidget = useMemo(
    () => widgets.find((w) => w.id === selectedWidgetId) ?? null,
    [widgets, selectedWidgetId]
  );

  const layoutSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scheduleLayoutSync = useCallback(
    (newLayout: LayoutItem[]) => {
      // The dashboard's own pages/filters are still loading (async, see
      // useDashboardFilterContext) -- widgets from the *new* active
      // dashboard can briefly render before pages/activePageId catch up.
      // Any layout react-grid-layout reports during that window is not
      // trustworthy (it may be reacting to a transient widgets/layout
      // mismatch), so don't schedule a persist for it at all.
      if (!filterCtx.initialLoadDone) return;
      // Capture undo snapshot before persisting the layout change
      pushUndoSnapshot();
      if (layoutSyncTimerRef.current) clearTimeout(layoutSyncTimerRef.current);
      // Bind the save to the dashboard that was active when the layout
      // change happened. Without this, switching dashboards inside the
      // 400ms debounce window lets this timer fire against whatever
      // dashboard is active *then* (re-reading store state at fire time),
      // persisting a stale/transient layout onto the wrong dashboard's
      // charts -- e.g. every widget collapsing to react-grid-layout's
      // "no matching layout entry" default ({x:0,y:index,w:1,h:1}).
      const dashboardIdAtSchedule = activeDashboardId;
      layoutSyncTimerRef.current = setTimeout(() => {
        if (!shouldPersistLayoutSync(dashboardIdAtSchedule, useDashboardStore.getState().activeDashboardId)) return;
        newLayout.forEach((l) => {
          const widget = widgets.find((w) => w.id === l.i);
          if (widget?.chartId) void updateChartLayout(widget.id, l);
        });
      }, 400);
    },
    [widgets, updateChartLayout, activeDashboardId, filterCtx.initialLoadDone]
  );

  // Cancel outright (don't just detect-and-skip) the moment the user
  // navigates to a different dashboard, so a pending save from the
  // previous dashboard never fires at all.
  useEffect(() => {
    return () => {
      if (layoutSyncTimerRef.current) clearTimeout(layoutSyncTimerRef.current);
    };
  }, [activeDashboardId]);

  const applyLayoutPreset = useCallback(
    (preset: LayoutPreset) => {
      const defaultPage = filterCtx.defaultPageIdRef.current || filterCtx.pages[0]?.id || null;
      const scopedItems = filterCtx.pageLayout.length ? filterCtx.pageLayout : layout;
      const ordered = [...scopedItems].sort((a, b) => a.y - b.y || a.x - b.x);
      pushUndoSnapshot();
      const scaffold = applyPresetWithScaffolds(preset, ordered, widgets);
      const { nextLayout, newLayoutItems } = scaffold;
      // Empty slots start filled from the selected source, not as blocks to connect one by one.
      const sourceState = useDataSourceStore.getState();
      const sourceId = sourceState.selectedId;
      const newWidgets = prefillSlots(
        scaffold.newWidgets,
        sourceId ? { id: sourceId, schema: sourceState.schemaCache[sourceId] } : null,
      );
      const fullLayout = [...nextLayout, ...newLayoutItems];
      // Layout includes scaffolds in one merge — do not also addWidget() them
      // (that would duplicate layout entries).
      filterCtx.updatePageLayout(filterCtx.activePageId, fullLayout, defaultPage);
      if (newWidgets.length > 0) {
        const prevWidgets = useDashboardStore.getState().widgets;
        useDashboardStore.getState().setWidgets([...prevWidgets, ...newWidgets]);
        for (const w of newWidgets) {
          if (w.dataSourceId) void useDashboardStore.getState().createChartAndFetchData(w);
        }
      }
      fullLayout.forEach((l) => {
        const w = widgets.find((wi) => wi.id === l.i) || newWidgets.find((wi) => wi.id === l.i);
        if (w?.chartId) void filterCtx.updateChartLayout(w.id, l);
      });
      if (newWidgets.length > 0) {
        message.success(t('layout_preset_scaffolds_added', { count: newWidgets.length }));
      } else {
        message.success(t('layout_presets_hint'));
      }
    },
    [filterCtx, layout, widgets, t],
  );

  // Filters and Properties side by side leave about half a laptop screen for the canvas. Below
  // 1600 px, whichever panel was just opened folds the other (Figma / Power BI pane behaviour).
  const showsPropertiesPanel = isEditMode && !isPropertiesCollapsed;
  const { filtersPanelOpen, setFiltersPanelOpen } = filterCtx;
  useEffect(() => {
    if (showsPropertiesPanel && filtersPanelOpen && window.innerWidth < 1600) setFiltersPanelOpen(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to Properties opening only
  }, [showsPropertiesPanel]);
  useEffect(() => {
    if (filtersPanelOpen && showsPropertiesPanel && window.innerWidth < 1600) setPropertiesCollapsed(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- react to Filters opening only
  }, [filtersPanelOpen]);

  const clearDateFilters = useCallback(() => {
    handleToolbarRuntimeFiltersChange(filterCtx.runtimeFilters.filter((f) => !isDateRuntimeFilter(f)));
  }, [filterCtx.runtimeFilters, handleToolbarRuntimeFiltersChange]);

  const applyStoryStarter = useCallback(
    (starterId: StoryStarterId) => {
      const built = buildStoryStarterLayout(starterId, (key) => t(key));
      if (!built) return;
      pushUndoSnapshot();
      const defaultPage = filterCtx.defaultPageIdRef.current || filterCtx.pages[0]?.id || null;
      const scopedItems = filterCtx.pageLayout.length ? filterCtx.pageLayout : layout;
      filterCtx.updatePageLayout(
        filterCtx.activePageId,
        [...scopedItems, ...built.layout],
        defaultPage,
      );
      const prevWidgets = useDashboardStore.getState().widgets;
      useDashboardStore.getState().setWidgets([...prevWidgets, ...built.widgets]);
      built.widgets.forEach((w) => {
        void createChartAndFetchData(w);
      });
      message.success(t('story_starter_added', { count: built.widgets.length }));
    },
    [createChartAndFetchData, filterCtx, layout, t],
  );

  const handleAddFilterPreset = useCallback(
    async (partial: Partial<DashboardFilter>) => {
      const primaryDs = inferPrimaryDataSourceId(widgets);
      const filter: DashboardFilter = {
        id: newId(),
        name: partial.name || td('new_filter_default'),
        type: partial.type || 'dropdown',
        field: partial.field || '',
        isGlobal: true,
        ...(primaryDs ? { dataSourceId: primaryDs } : {}),
        ...partial,
      };
      const next = [...filterCtx.globalFiltersConfig, filter];
      await filterCtx.saveGlobalFilters(next);
      // Compact UX: open the lightweight filter panel so the user can immediately apply/adjust values.
      // (Open the heavy editor only if the user explicitly clicks "Manage filters" from the top bar.)
      filterCtx.setFiltersPanelOpen(true);
    },
    [filterCtx, widgets, td],
  );

  const createFromTemplate = async (template: DashboardTemplate, dashboardName?: string) => {
    if (isEnterpriseEdition && !isValidUuid(currentProjectId != null ? String(currentProjectId) : null)) {
      throw new Error('Select a valid project before creating a dashboard');
    }

    setCreatingTemplateId(template.id);
    try {
      const response = await chartService.createDashboardFromTemplate({
        templateId: template.id,
        projectId: isEnterpriseEdition ? currentProjectId : undefined,
        dashboardName: dashboardName || template.default_dashboard_name,
      });

      await fetchDashboards();
      const createdId = response?.dashboard?.id;
      if (createdId) {
        setActiveDashboardId(String(createdId));
        await loadDashboardById(String(createdId));
        setSidebarSection((cur) => (cur === 'modeling' ? 'dashboards' : cur));
      }

      const title = response?.dashboard?.title || template.default_dashboard_name || template.name;
      message.success(`Created ${title}`);
    } catch (error) {
      message.error(formatApiValidationError(error));
      throw error;
    } finally {
      setCreatingTemplateId(null);
    }
  };

  /** A chart from the library placed on this board (shared, not copied), at a spot or at the end. */
  const addLibraryChart = useCallback(
    async (chart: LibraryChart, position?: { x: number; y: number }) => {
      if (!activeDashboardId) return;
      try {
        await linkWidgetToDashboard(
          { id: `lib-${chart.chartId}`, chartId: chart.chartId, title: chart.title, chartType: chart.chartType as WidgetInstance['chartType'] } as WidgetInstance,
          { i: `lib-${chart.chartId}`, w: 6, h: 5, ...(position ?? {}), ...(filterCtx.activePageId ? { pageId: filterCtx.activePageId } : {}) } as LayoutItem,
          String(activeDashboardId),
        );
      } catch (err) {
        message.error(err instanceof Error ? err.message : t('add_chart_failed'));
      }
    },
    [activeDashboardId, linkWidgetToDashboard, filterCtx.activePageId, t],
  );

  /** Something dragged from the Add panel onto the canvas lands where it was dropped. */
  const handleDropItem = useCallback(
    (item: CanvasDragItem, position: { x: number; y: number }) => {
      if (item.kind === 'chart') {
        void addLibraryChart({ chartId: item.chartId, title: item.title, chartType: item.chartType }, position);
        return;
      }
      const template = WIDGET_TEMPLATES.find((tpl) => tpl.type === item.type);
      if (template) void addWidget(template, position);
    },
    // addWidget is redefined each render; the drop always uses the current one.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [addLibraryChart],
  );

  const isFullPageSection = sidebarSection === 'modeling';

  // One set of page actions for the tabs, the Pages panel and the overview.
  const pageHandlers: PageHandlers = {
    onSelect: filterCtx.setActivePageId,
    onCreate: async (name) => {
      if (!activeDashboardId) return;
      const page = await chartService.createPage(activeDashboardId, name);
      filterCtx.setPages((prev) => [...prev, page]);
      filterCtx.setActivePageId(page.id);
      if (filterCtx.pages.length === 0) {
        filterCtx.defaultPageIdRef.current = page.id;
        await chartService.setDefaultPage(activeDashboardId, page.id);
      }
    },
    onRename: async (pageId, name) => {
      if (!activeDashboardId) return;
      await chartService.updatePage(activeDashboardId, pageId, { name });
      filterCtx.setPages((prev) => prev.map((p) => (p.id === pageId ? { ...p, name } : p)));
    },
    onDelete: async (pageId, moveWidgetsToPageId) => {
      await filterCtx.deletePage(pageId, moveWidgetsToPageId);
    },
    onReorder: async (pageIds) => {
      if (!activeDashboardId) return;
      const reordered = await chartService.reorderPages(activeDashboardId, pageIds);
      filterCtx.setPages(reordered as DashboardPageItem[]);
    },
    onSetDefault: async (pageId) => {
      if (!activeDashboardId) return;
      await chartService.setDefaultPage(activeDashboardId, pageId);
      filterCtx.defaultPageIdRef.current = pageId;
      message.success(td('default_page_set'));
    },
  };
  const pageSummaries = useMemo(
    () => summarizePages(filterCtx.pages, widgets, layout, filterCtx.defaultPageIdRef.current),
    // defaultPageIdRef is a ref; pages changing re-reads it
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterCtx.pages, widgets, layout]
  );
  // The storyboard: every page at a glance instead of the board.
  const [pagesOverview, setPagesOverview] = useState(false);
  useEffect(() => setPagesOverview(false), [activeDashboardId]);
  const openPage = useCallback(
    (pageId: string) => {
      filterCtx.setActivePageId(pageId);
      setPagesOverview(false);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filterCtx.setActivePageId]
  );
  const presentFrom = useCallback(
    (pageId: string) => {
      openPage(pageId);
      const wrapper = document.querySelector('.studio-wrapper') as (HTMLElement & { webkitRequestFullscreen?: () => void }) | null;
      if (wrapper?.requestFullscreen) void wrapper.requestFullscreen();
      else wrapper?.webkitRequestFullscreen?.();
    },
    [openPage]
  );
  // Presenting: arrow keys and Page Up / Page Down move through the pages like slides.
  useEffect(() => {
    if (!isFullscreen || filterCtx.pages.length < 2) return undefined;
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"], .ant-select, .ant-picker')) return;
      const step = e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0;
      if (!step) return;
      const ids = filterCtx.pages.map((p) => p.id);
      const at = Math.max(0, ids.indexOf(filterCtx.activePageId ?? ids[0]));
      const next = ids[at + step];
      if (!next) return;
      e.preventDefault();
      filterCtx.setActivePageId(next);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFullscreen, filterCtx.pages, filterCtx.activePageId]);

  if (!mounted) return null;

  // Show error state if fetching failed
  if (dashboardError) {
    return (
      <AicserUi>
        <div className="flex min-h-screen w-full flex-col items-center justify-center gap-6 p-12 text-center">
          <h2 className="text-xl font-semibold text-destructive">{t('failed_load')}</h2>
          <p className="text-sm text-muted-foreground">
            {dashboardError === 'timeout' ? t('load_slow') : t('load_failed_hint')}
          </p>
          <Button onClick={() => fetchDashboards()}>{t('retry')}</Button>
        </div>
      </AicserUi>
    );
  }

  // Show loading state while fetching dashboards or waiting for project or first load
  if (isLoadingDashboards || (isEnterpriseEdition && !currentProjectId) || !hasLoadedDashboards) {
    return (
      <AppLoadingIndicator
        variant="full"
        tip={
          <>
            <span className="text-muted-foreground">
              {isEnterpriseEdition && !currentProjectId ? t('waiting_project') : t('loading_dashboards')}
            </span>
            {isEnterpriseEdition && !currentProjectId && (
              <>
                <span className="mt-1 block text-[13px] text-muted-foreground">
                  {projectWaitTimedOut ? t('waiting_project_timeout') : t('waiting_project_hint')}
                </span>
                {projectWaitTimedOut && (
                  <AicserUi>
                    <Button className="mt-3" onClick={() => router.push('/settings?tab=project')}>
                      {t('waiting_project_cta')}
                    </Button>
                  </AicserUi>
                )}
              </>
            )}
          </>
        }
      />
    );
  }

  // Show empty state ONLY when project is selected but has no dashboards
  if (dashboards.length === 0) {
    return (
      <AicserUi>
        <div
          style={{
            minHeight: '100vh',
            width: '100%',
            overflowY: 'auto',
            overflowX: 'hidden',
            boxSizing: 'border-box',
            padding: '48px 24px 64px',
            background: 'var(--color-background)',
          }}
        >
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              textAlign: 'center',
              gap: '24px',
              width: '100%',
              maxWidth: 1080,
              margin: '0 auto',
            }}
          >
          <LayoutDashboard className="size-16 text-primary" />
          <div>
            <h2 className="mb-2 text-xl font-semibold">{t('create_first_dashboard')}</h2>
            <p className="text-sm text-muted-foreground">{t('create_first_dashboard_desc')}</p>
          </div>
          <Button
            size="lg"
            disabled={creatingDashboard}
            data-guide="new-dashboard"
            onClick={() => void handleWizardCreateWithLayout(td('wizard_default_name'), 'blank')}
            className="mt-4"
          >
            {creatingDashboard ? <Spinner className="size-4" /> : <Plus />}
            {t('create_dashboard')}
          </Button>

          <div className="mt-2 flex w-full items-center gap-3 text-sm text-muted-foreground">
            <span className="h-px flex-1 bg-border" />
            {td('or_sample_dashboard')}
            <span className="h-px flex-1 bg-border" />
          </div>

          {isLoadingTemplates ? (
            <div className="mt-4 flex justify-center">
              <Spinner />
            </div>
          ) : sampleTemplates.length > 0 ? (
            <div
              style={{
                width: '100%',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: 12,
                marginTop: 8,
              }}
            >
              {sampleTemplates.map((template) => (
                <div
                  key={template.id}
                  style={{
                    border: '1px solid var(--color-border)',
                    borderRadius: 10,
                    padding: 14,
                    background: 'var(--color-card)',
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                    minHeight: 232,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                    <span className="font-medium leading-snug">{template.name}</span>
                    <Badge>{template.category}</Badge>
                  </div>

                  <p className="text-xs text-muted-foreground">{template.description}</p>

                  <div className="flex flex-wrap gap-1.5">
                    {(template.widgets || []).slice(0, 3).map((widget) => (
                      <Badge key={`${template.id}-${widget.name}`} variant="outline">
                        {widget.name}
                      </Badge>
                    ))}
                  </div>

                  <Button
                    variant="outline"
                    className="mt-auto"
                    disabled={creatingTemplateId === template.id}
                    onClick={() => createFromTemplate(template)}
                  >
                    {creatingTemplateId === template.id ? <Spinner className="size-3" /> : null}
                    <UiText s="Use Template" />
                  </Button>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 text-sm text-muted-foreground">
              {t('no_sample_dashboards')}
            </p>
          )}
          </div>
        </div>
      </AicserUi>
    );
  }

  return (
    <PermissionGuard
      permission={Permission.DASHBOARD_VIEW}
      loadingFallback={<AppLoadingIndicator variant="inline" tip={t('loading_dashboards')} />}
      fallback={
        <div style={{ padding: 48, maxWidth: 480, margin: '0 auto' }}>
          <AicserUi>
            <Alert variant="warning" title={t('no_dashboard_permission')}>
              {t('no_dashboard_permission_desc')}
            </Alert>
          </AicserUi>
        </div>
      }
    >
    <DashboardPageShell fullBleed>
      <div
        className={`studio-wrapper dashboard-studio-root ${!isEditMode ? 'view-mode' : ''}`}
        id="studio-wrapper"
      >
        <div className="studio-body">
          <main
            className="studio-canvas-area"
            style={{
              flexDirection: 'column',
              display: 'flex',
              padding: 0,
            }}
          >
            <div className="dashboard-workspace">
            <StudioSidebarRail
              activeSection={sidebarSection}
              onSectionChange={handleSidebarSectionChange}
            />
            <SurfaceInlineAsk
              open={Boolean(inlineAskWidget)}
              anchor={inlineAskWidget ? document.querySelector(`[data-widget-id="${inlineAskWidget}"]`) : null}
              scopeLabel={widgets.find((w) => w.id === inlineAskWidget)?.title || td('untitled_widget')}
              onClose={() => setInlineAskWidget(null)}
              onSubmit={(question: string) => {
                const scope = widgets.find((w) => w.id === inlineAskWidget)?.title || td('untitled_widget');
                setPendingAiQuestion({ id: Date.now(), text: tAsk('inline_question', { scope, question }) });
                handleSidebarSectionChange('ai');
              }}
            />
            <StudioSidebarPanel
              activeSection={sidebarSection}
              isFullPage={isFullPageSection}
              onCollapse={() => handleSidebarSectionChange(null)}
            >
              {sidebarSection === 'dashboards' && <DashboardsSection />}
              {sidebarSection === 'pages' && (
                <DashboardPagesPanel
                  summaries={pageSummaries}
                  activePageId={filterCtx.activePageId}
                  defaultPageId={filterCtx.defaultPageIdRef.current}
                  readOnly={!isEditMode}
                  handlers={{ ...pageHandlers, onSelect: openPage }}
                  onOverview={() => setPagesOverview(true)}
                  navigation={navigationFromConfig(activeDashboard?.config)}
                  onNavigationChange={(next) =>
                    void applyDashboardNavigation(next as Record<string, string>).then(
                      () => message.success(td('nav_saved')),
                      (err: unknown) => message.error(formatApiValidationError(err)),
                    )
                  }
                />
              )}
              {sidebarSection === 'modeling' && (
                <DataModelingSection
                  onRelationshipSelect={setSelectedRelationship}
                  selectedRelationshipId={selectedRelationship?.id ?? null}
                />
              )}
              {sidebarSection === 'ai' && (
                <AiChatSection
                  activeDashboardId={activeDashboardId}
                  activeDashboardName={dashboards.find((d) => d.id === activeDashboardId)?.name}
                  pendingQuestion={pendingAiQuestion}
                />
              )}
            </StudioSidebarPanel>
            <div className="dashboard-workspace-main" style={{ display: isFullPageSection ? 'none' : undefined }}>
            {/* Title toolbar sits in the main column so the sidebar rail reaches the app header */}
            {!isFullscreen && (
              <>
              <DashboardTabs
                renderAddButton={(button) => (
                  <AddPopover
                    widgets={widgets}
                    open={addPanelOpen}
                    onOpenChange={setAddPanelOpen}
                    onAddBlock={(template) => void addWidget(template)}
                    onAddChart={(chart) => void addLibraryChart(chart)}
                    onAddFilterPreset={(preset) => void handleAddFilterPreset(preset)}
                    onOpenFilterManager={() => filterCtx.setFiltersEditorOpen(true)}
                    onApplyLayoutPreset={applyLayoutPreset}
                    onOpenAi={() => handleSidebarSectionChange('ai')}
                  >
                    {button}
                  </AddPopover>
                )}
                activePageId={filterCtx.activePageId}
                pages={filterCtx.pages}
                runtimeFilters={filterCtx.runtimeFilters}
                collabConnected={collabConnected}
                collabPeerCount={collabPeers}
                collabActiveUsers={collabActiveUsers}
                collabCommentsOpen={collabCommentsOpen}
                onCollabCommentsOpenChange={setCollabCommentsOpen}
                onCommentPosted={handleCommentPosted}
                selectedWidgetId={selectedWidgetId}
                feedPostId={linkedFeedPostId || null}
                snapshotOutdated={feedSnapshotOutdated}
                snapshotVersion={linkedFeedSnapshotVersion || undefined}
                onUpdateSnapshot={linkedFeedPostId ? () => void handleUpdateFeedSnapshot() : undefined}
                updatingSnapshot={updatingFeedSnapshot}
              />
              {remixSource ? (
                <DashboardRemixBanner remix={remixSource} dashboardTitle={activeDashboard?.name} />
              ) : null}
              </>
            )}
            <div
              className={`dashboard-page-chrome${isFullscreen ? ' dashboard-page-chrome-presentation' : ''}`}
            >
              <StudioContextBar
                pages={filterCtx.pages}
                activePageId={filterCtx.activePageId}
                defaultPageId={filterCtx.defaultPageIdRef.current}
                globalFiltersConfig={filterCtx.globalFiltersConfig}
                pageFiltersConfig={filterCtx.pageFiltersConfig}
                combinedFiltersConfig={filterCtx.combinedFiltersConfig}
                runtimeFilters={filterCtx.runtimeFilters}
                onRuntimeFiltersChange={filterCtx.handleRuntimeFiltersChange}
                filtersPanelOpen={filterCtx.filtersPanelOpen}
                onFiltersPanelOpenChange={filterCtx.setFiltersPanelOpen}
                filtersEditorOpen={filterCtx.filtersEditorOpen}
                onFiltersEditorOpenChange={filterCtx.setFiltersEditorOpen}
                pageFiltersEditorOpen={filterCtx.pageFiltersEditorOpen}
                onPageFiltersEditorOpenChange={filterCtx.setPageFiltersEditorOpen}
                onSavePageFilters={filterCtx.savePageFilters}
                dataSourceOptions={filterCtx.dataSourceOptions}
                tableOptionsBySource={filterCtx.tableOptionsBySource}
                widgetScopeOptions={filterCtx.widgetScopeOptions}
                filterFieldConflicts={filterCtx.filterFieldConflicts}
                dashboardId={activeDashboardId ?? undefined}
                studioWidgets={widgets}
                onSaveGlobalFilters={filterCtx.saveGlobalFilters}
                parameters={filterCtx.parametersConfig}
                onSaveParameters={filterCtx.saveParameters}
                views={{
                  getState: filterCtx.currentViewState,
                  applyState: filterCtx.applyViewState,
                  ready: filterCtx.initialLoadDone,
                  initialViewId: filterCtx.initialViewId,
                  openDefault: filterCtx.openDefaultView,
                  onViewApplied: filterCtx.handleViewApplied,
                }}
                fetchFilterOptions={filterCtx.fetchFilterOptions}
                widgetCount={filterCtx.pageWidgets.length}
                onApplyLayoutPreset={applyLayoutPreset}
                onResetLayout={() => {
                  const defaultPage = filterCtx.defaultPageIdRef.current || filterCtx.pages[0]?.id || null;
                  const reset = filterCtx.pageLayout.map((l, i) => ({ ...l, x: 0, y: i * 5, w: l.w, h: l.h }));
                  filterCtx.updatePageLayout(filterCtx.activePageId, reset, defaultPage);
                }}
                hideLayout={isFullscreen || !isEditMode}
                onRefresh={!isFullscreen ? filterCtx.handleManualRefresh : undefined}
                refreshing={filterCtx.refreshing}
                onClearFilters={!isFullscreen ? handleToolbarClearFilters : undefined}
                lastRefreshedLabel={!isFullscreen ? filterCtx.lastRefreshedLabel : undefined}
                autoRefreshMinutes={filterCtx.autoRefreshMinutes}
                onAutoRefreshIntervalChange={
                  isEditMode && !isFullscreen ? filterCtx.setAutoRefreshMinutes : undefined
                }
                dashboardColorPalette={dashboardColorPalette}
                onDashboardColorPaletteChange={
                  isEditMode && !isFullscreen
                    ? (id) => void handleDashboardColorPaletteChange(id)
                    : undefined
                }
                readOnly={!isEditMode}
                presentationMode={isFullscreen}
                presentationTitle={
                  dashboards.find((d) => d.id === activeDashboardId)?.name
                }
                presentationSubtitle={
                  dashboards.find((d) => d.id === activeDashboardId)?.description
                }
                onExitPresentation={() => void exitDocumentFullscreen()}
                dataSourceIds={dashboardDataSourceIds}
                pageTabProps={{
                  showEmptyPlaceholder: true,
                  readOnly: !isEditMode,
                  ...pageHandlers,
                }}
              />
              {filterCtx.filtersFailed ? (
                <p className="m-0 flex items-center gap-2 px-1 py-1 text-sm text-muted-foreground" role="status">
                  {td('filters_not_loaded')}
                  <Button variant="link" size="sm" className="h-auto px-0" onClick={filterCtx.retryFilters}>
                    {td('retry')}
                  </Button>
                </p>
              ) : null}
              {(filterCtx.combinedFiltersConfig.length > 0 || filterCtx.parametersConfig.length > 0) &&
              (!isEditMode || isFullscreen) ? (
                <DashboardFilterPanel
                  variant="toolbar"
                  filters={filterCtx.combinedFiltersConfig}
                  parameters={filterCtx.parametersConfig}
                  parameterValues={filterCtx.parameterValues}
                  onParameterChange={filterCtx.handleParameterChange}
                  loadParameterOptions={filterCtx.loadParameterOptions}
                  runtimeFilters={filterCtx.runtimeFilters}
                  onChange={handleToolbarRuntimeFiltersChange}
                  fetchOptions={filterCtx.fetchFilterOptions}
                  fetchFieldStats={filterCtx.fetchFilterFieldStats}
                  minimal={!isEditMode || isFullscreen}
                  showHeader={false}
                  onClearAll={handleToolbarClearFilters}
                  onRefresh={filterCtx.handleManualRefresh}
                  refreshing={filterCtx.refreshing}
                  // Normal view mode already has these on the main studio
                  // toolbar (StudioContextBar) - showing them here too was a
                  // duplicate refresh button and a stranded-from-the-filter-
                  // icon reset button. Presentation/fullscreen mode hides its
                  // own toolbar controls, so this remains the only place for
                  // them there.
                  showToolbarActions={isFullscreen}
                />
              ) : null}
            </div>

            <div
              className="studio-canvas-scroll"
              style={{
                flex: 1,
                width: '100%',
                overflowX: 'hidden',
                overflowY: 'auto',
                minHeight: 0,
                padding: isFullscreen ? '8px 24px 24px' : '16px',
                position: 'relative',
              }}
              onClick={() => {
                setSelectedWidgetId(null);
                setPropertiesCollapsed(true);
              }}
            >
              {isEditMode && collabConnected ? (
                <DashboardCollabOverlay cursors={collabPeerCursors} selfUserId={collabSelfUserId} />
              ) : null}
              {isBuilding && buildProgress ? (
                <DashboardBuildLiveBanner
                  progress={buildProgress}
                  isConnected={isBuildLiveConnected}
                  transport={buildTransport}
                />
              ) : null}
              <DashboardPaletteProvider palette={activeDashboard?.config?.default_color_palette as string | undefined}>
              {pagesOverview && !isFullscreen && filterCtx.pages.length ? (
                <DashboardPagesOverview
                  title={activeDashboard?.name}
                  summaries={pageSummaries}
                  activePageId={filterCtx.activePageId}
                  defaultPageId={filterCtx.defaultPageIdRef.current}
                  readOnly={!isEditMode}
                  onOpen={openPage}
                  onBack={() => setPagesOverview(false)}
                  onPresent={presentFrom}
                  onCreate={
                    isEditMode
                      ? () => void pageHandlers.onCreate?.(td('pages_new_name', { n: filterCtx.pages.length + 1 }))
                      : undefined
                  }
                />
              ) : !isEditMode && activeDashboardId ? (
                <>
                  <DashboardExecutiveBanner
                    keyInsight={executiveMeta.keyInsight}
                    storyArc={executiveMeta.storyArc}
                    widgetInsights={widgetInsights}
                    dashboardId={activeDashboardId}
                  />
                  <DashboardViewerGrid
                    widgets={studioView.visibleWidgets}
                    layout={studioView.visibleLayout}
                    dashboardId={activeDashboardId}
                    runtimeFilters={filterCtx.runtimeFilters}
                    onCrossFilter={filterCtx.handleCrossFilter}
                    onWidgetChartClick={filterCtx.handleWidgetChartClick}
                    onRetryWidget={studioView.handleRetryWidget}
                    onClearDateFilters={clearDateFilters}
                    refreshing={filterCtx.refreshing}
                  />
                </>
              ) : (
              <DashboardCanvas
                widgets={filterCtx.pageWidgets}
                layout={filterCtx.pageLayout}
                dashboardId={activeDashboardId ?? undefined}
                runtimeFilters={filterCtx.runtimeFilters}
                onCrossFilter={filterCtx.handleCrossFilter}
                onClearDateFilters={clearDateFilters}
                onWidgetChartClick={filterCtx.handleWidgetChartClick}
                readOnly={!isEditMode}
                pages={filterCtx.pages}
                onMoveWidgetToPage={async (widgetId, pageId) => {
                  await filterCtx.moveWidgetToPage(widgetId, pageId);
                  message.success(td('move_to_page_success'));
                }}
                selectedWidgetId={selectedWidgetId}
                setSelectedWidgetId={setSelectedWidgetId}
                setLayout={setLayout}
                onPageLayoutChange={filterCtx.handlePageLayoutChange}
                peerEditingWidgetId={peerEditingWidgetId}
                onCollabCursorMove={collabConnected ? collabEmitCursorMove : undefined}
                removeWidget={removeWidget}
                duplicateWidget={duplicateWidget}
                onAddWidget={(template) => {
                  if (template) addWidget(template);
                }}
                onApplyStoryStarter={applyStoryStarter}
                onDropItem={handleDropItem}
                onOpenAddPanel={() => setAddPanelOpen(true)}
                setPropertiesCollapsed={setPropertiesCollapsed}
                onUpdateWidget={onUpdateWidget}
                onLayoutSync={scheduleLayoutSync}
              />
              )}
              </DashboardPaletteProvider>
            </div>
            </div>

            {isEditMode &&
            !isFullscreen &&
            (filterCtx.combinedFiltersConfig.length > 0 || filterCtx.parametersConfig.length > 0) ? (
              <DashboardFilterPanel
                variant="panel"
                filters={filterCtx.combinedFiltersConfig}
                parameters={filterCtx.parametersConfig}
                parameterValues={filterCtx.parameterValues}
                onParameterChange={filterCtx.handleParameterChange}
                loadParameterOptions={filterCtx.loadParameterOptions}
                runtimeFilters={filterCtx.runtimeFilters}
                onChange={filterCtx.handleRuntimeFiltersChange}
                fetchOptions={filterCtx.fetchFilterOptions}
                fetchFieldStats={filterCtx.fetchFilterFieldStats}
                minimal={false}
                open={filterCtx.filtersPanelOpen}
                onClose={() => filterCtx.setFiltersPanelOpen(false)}
                onClearAll={() => filterCtx.handleRuntimeFiltersChange([])}
              />
            ) : null}
            </div>
          </main>


          {/* Right properties — docked flex sibling (pushes canvas like left sidebar) */}
          {sidebarSection === 'modeling' && selectedRelationship ? (
            <RelationshipDetailsPanel
              relationship={selectedRelationship}
              onClose={() => setSelectedRelationship(null)}
            />
          ) : isEditMode ? (
            <PropertiesPanel
              selectedWidget={selectedWidget}
              selectedWidgetId={selectedWidgetId}
              widgets={widgets}
              setWidgets={setWidgets}
              removeWidget={removeWidget}
              isCollapsed={isPropertiesCollapsed || sidebarSection === 'modeling'}
              onCollapse={() => setPropertiesCollapsed(true)}
              onExpand={sidebarSection === 'modeling' ? undefined : () => setPropertiesCollapsed(false)}
              dashboardPages={filterCtx.pages.map((p) => ({ id: p.id, name: p.name }))}
              globalFiltersConfig={filterCtx.globalFiltersConfig}
              pageFiltersConfig={filterCtx.pageFiltersConfig}
              runtimeFilters={filterCtx.runtimeFilters}
              onRuntimeFiltersChange={filterCtx.handleRuntimeFiltersChange}
              onOpenManageFilters={() => filterCtx.setPageFiltersEditorOpen(true)}
              onOpenDataModeling={() => handleSidebarSectionChange('modeling')}
              onSelectWidget={setSelectedWidgetId}
            />
          ) : null}
        </div>
      </div>
      <Dialog open={chartImport.importOpen} onOpenChange={(open) => { if (!open) chartImport.handleImportCancel(); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('chart_import_title')}</DialogTitle>
          </DialogHeader>
          <DashboardLibrarySelect
            value={chartImport.targetDashboardId}
            onChange={chartImport.setTargetDashboardId}
            placeholder={t('chart_import_select_dashboard')}
            defaultFacet="recent"
          />
          <DialogFooter>
            <Button variant="outline" onClick={chartImport.handleImportCancel}><UiText s="Cancel" /></Button>
            <Button disabled={chartImport.importing} onClick={() => void chartImport.handleImportConfirm()}>
              {chartImport.importing ? <Spinner className="size-3" /> : null}
              {t('chart_import_confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </DashboardPageShell>
    </PermissionGuard>
  );
}

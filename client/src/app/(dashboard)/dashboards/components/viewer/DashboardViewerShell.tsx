'use client';

import { loginHref } from '@/lib/returnTo';
import { DataFreshnessBadge } from '../DataFreshnessBadge';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  CircleAlert,
  Download,
  FileSpreadsheet,
  FileText,
  Image,
  LayoutGrid,
  Moon,
  Printer,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Sun,
} from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { startWork } from '@/lib/ui/backgroundWork';
import AicserLogo from '@/components/ui/Logo';
import { useThemeMode } from '@/components/Providers/ThemeModeContext';
import { useAuthStore } from '@/stores/useAuthStore';
import { DashboardFilterPanel } from '../DashboardFilterPanel';
import type { RuntimeFilter } from '../../utils/filterOperators';
import { DashboardPageTabs, type DashboardPageItem } from '../DashboardPageTabs';
import { DashboardPaletteProvider } from '../../widgets/DashboardPaletteContext';
import { isDateRuntimeFilter } from '../../utils/filterOperators';
import { DashboardViewerGrid } from './DashboardViewerGrid';
import { DashboardExecutiveBanner } from './DashboardExecutiveBanner';
import { DashboardAppNav, DashboardNavChips } from '../pages/DashboardAppNav';
import { DashboardHome } from '../pages/DashboardHome';
import { ActiveFilterChips } from './CrossFilterChips';
import { summarizePages } from '../pages/pageContents';
import { HOME_PAGE_ID, resolveNavigation, type DashboardNavigation } from '../../utils/dashboardNavigation';
import { widgetInsightsFromWidgets } from '../../utils/dashboardExecutiveMeta';
import '../AddDashboardDrawer.css';
import type { LayoutItem, WidgetInstance } from '../../stores/useDashboardStore';
import type {
  DashboardFilter,
  DashboardParameter,
  DashboardViewState,
  ParameterValues,
} from '@/types/dashboard';
import { DashboardViewsMenu } from '../DashboardViewsMenu';
import { exportDashboardCanvas, printDashboardOnly } from '../../services/exportDashboardService';
import { exportCSV } from '../../services/exportChartDataService';
import { useSubscriptionStore } from '@/stores/useSubscriptionStore';
import { shouldApplyWatermark } from '@/utils/watermark';
import { isEmbedChromeHidden } from '../../utils/isEmbedChromeHidden';
import { navigateToStudio } from '../../utils/studioNavigation';
import { AUTO_REFRESH_INTERVAL_OPTIONS } from '../../hooks/useDashboardRefresh';
import { menuItemWithDescription } from '@/components/Feed/MenuItemWithDescription';
import { plainError } from '@/lib/ui/plainError';

export type DashboardViewerMeta = {
  id: string;
  title: string;
  description?: string;
  keyInsight?: string;
  storyArc?: string;
  /** The dashboard's own default chart palette (config.default_color_palette). */
  colorPalette?: string;
  /** How readers move between pages (config.navigation). */
  navigation?: DashboardNavigation;
  /** The owner organization's mark: shares and embeds read as its own app. */
  brand?: { name?: string; logoUrl?: string };
};

type Props = {
  meta: DashboardViewerMeta;
  pages: DashboardPageItem[];
  activePageId: string | null;
  onPageSelect: (pageId: string) => void;
  combinedFiltersConfig: DashboardFilter[];
  pageFilterFields?: string[];
  runtimeFilters: RuntimeFilter[];
  onRuntimeFiltersChange: (filters: RuntimeFilter[]) => void;
  onCrossFilter: (field: string, value: unknown) => void;
  widgets: WidgetInstance[];
  layout: LayoutItem[];
  /** Every page's widgets and layout, for the home of page cards and the navigation. */
  allWidgets?: WidgetInstance[];
  allLayout?: LayoutItem[];
  defaultPageId?: string | null;
  dashboardId: string;
  onRetryWidget?: (widgetId: string) => void;
  onManualRefresh?: () => void;
  refreshing?: boolean;
  fetchFilterOptions: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }
  ) => Promise<unknown[]>;
  fetchFilterFieldStats: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }
  ) => Promise<{ min?: unknown; max?: unknown }>;
  variant?: 'shared' | 'embed';
  /** 0 = auto-refresh off; matches studio interval options when `onAutoRefreshIntervalChange` is set. */
  autoRefreshMinutes?: number;
  onAutoRefreshIntervalChange?: (minutes: number) => void;
  lastRefreshedLabel?: string;
  /** The dashboard's parameters, shown with its filters. */
  parameters?: DashboardParameter[];
  parameterValues?: ParameterValues;
  onParameterChange?: (id: string, values: Array<string | number>) => void;
  loadParameterOptions?: (id: string) => Promise<Array<string | number>>;
  /** Saved views (signed-in viewers of a shared dashboard). */
  views?: {
    getState: () => DashboardViewState;
    applyState: (state: DashboardViewState) => void;
    ready: boolean;
    initialViewId?: string | null;
    openDefault?: boolean;
  };
  /** Embed only: what visitors may save (the embed's download setting). Default none. */
  download?: 'none' | 'image' | 'data';
  /** Embed only: an export the host page asked for (SDK exportImage); a new nonce runs it. */
  exportRequest?: { format: 'png' | 'pdf'; nonce: number } | null;
};

function ViewerLoading({ title, message: msg }: { title: string; message?: string }) {
  return (
    <div className="shared-dashboard-loading">
      <div className="shared-dashboard-loading-spinner" />
      <div className="shared-dashboard-error-title">{title}</div>
      {msg ? <div className="shared-dashboard-error-message">{msg}</div> : null}
    </div>
  );
}

export function DashboardViewerShell({
  meta,
  pages,
  activePageId,
  onPageSelect,
  combinedFiltersConfig,
  pageFilterFields = [],
  runtimeFilters,
  onRuntimeFiltersChange,
  parameters = [],
  parameterValues,
  onParameterChange,
  loadParameterOptions,
  views,
  onCrossFilter,
  widgets,
  layout,
  allWidgets,
  allLayout,
  defaultPageId = null,
  dashboardId,
  onRetryWidget,
  onManualRefresh,
  refreshing = false,
  fetchFilterOptions,
  fetchFilterFieldStats,
  variant = 'shared',
  autoRefreshMinutes = 0,
  onAutoRefreshIntervalChange,
  lastRefreshedLabel,
  download = 'none',
  exportRequest = null,
}: Props) {
  const t = useTranslations('dashboard_viewer');
  const td = useTranslations('dashboards');
  const router = useRouter();
  const searchParams = useSearchParams();
  const { isDarkMode, setIsDarkMode } = useThemeMode();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const { planType } = useSubscriptionStore();
  const exportBranding = shouldApplyWatermark(planType);
  const hideChrome = variant === 'embed' || isEmbedChromeHidden(searchParams);

  // Pages as an app: a home of page cards and side navigation when the dashboard calls for them.
  const summaries = useMemo(
    () => summarizePages(pages, allWidgets ?? widgets, allLayout ?? layout, defaultPageId),
    [pages, allWidgets, widgets, allLayout, layout, defaultPageId],
  );
  const nav = resolveNavigation(meta.navigation, pages.length, 'app');
  const [onHome, setOnHome] = useState(false);
  const homeDecided = useRef(false);
  useEffect(() => {
    if (homeDecided.current || !pages.length) return;
    homeDecided.current = true;
    // A link to a page opens that page; otherwise readers start at home.
    if (nav.home && !searchParams?.get('page') && !searchParams?.get('page_id')) setOnHome(true);
  }, [pages.length, nav.home, searchParams]);
  const selectPlace = useCallback(
    (id: string) => {
      if (id === HOME_PAGE_ID) {
        setOnHome(true);
        return;
      }
      setOnHome(false);
      onPageSelect(id);
    },
    [onPageSelect],
  );
  const activePlace = onHome ? HOME_PAGE_ID : activePageId;
  const refreshRef = useRef(onManualRefresh);
  refreshRef.current = onManualRefresh;
  const widgetInsights = useMemo(() => widgetInsightsFromWidgets(widgets), [widgets]);
  const hasConfiguredFilters = combinedFiltersConfig.length > 0 || (parameters.length > 0 && !!onParameterChange);
  const dataFreshnessHint =
    lastRefreshedLabel && autoRefreshMinutes === 0 ? lastRefreshedLabel : null;

  useEffect(() => {
    if (!autoRefreshMinutes || !refreshRef.current) return;
    const ms = autoRefreshMinutes * 60 * 1000;
    const id = window.setInterval(() => refreshRef.current?.(), ms);
    return () => window.clearInterval(id);
  }, [autoRefreshMinutes]);

  const [exportBusy, setExportBusy] = useState(false);

  const handleExport = useCallback(
    async (format: 'png' | 'pdf' | 'print') => {
      if (exportBusy) return;
      const preparingKey =
        format === 'pdf'
          ? 'export_preparing_pdf'
          : format === 'print'
            ? 'export_preparing_print'
            : 'export_preparing_png';
      const work = startWork(t(preparingKey));
      setExportBusy(true);
      try {
        const common = {
          filename: meta.title,
          title: meta.title,
          subtitle: (meta.description || '').trim() || undefined,
          selector: '.dashboard-viewer-canvas',
          branding: exportBranding,
          matchTheme: true as const,
        };
        if (format === 'print') {
          await printDashboardOnly(common);
          work.done(t('export_print_ok'));
        } else {
          await exportDashboardCanvas(format, common);
          work.done(format === 'pdf' ? t('export_pdf_ok') : t('export_png_ok'));
        }
      } catch {
        work.fail(t('export_failed'), () => void handleExportRef.current(format));
      } finally {
        setExportBusy(false);
      }
    },
    [meta.title, meta.description, t, exportBranding, exportBusy]
  );
  // Try again in the tray runs the latest export, not the one from the failed click.
  const handleExportRef = useRef(handleExport);
  useEffect(() => {
    handleExportRef.current = handleExport;
  }, [handleExport]);

  const embedCsvWidgets =
    variant === 'embed' && download === 'data'
      ? widgets.filter((w) => w.chartData != null && !w.error && w.title)
      : [];
  const showEmbedDownload = variant === 'embed' && download !== 'none';
  const exportRef = useRef(handleExport);
  useEffect(() => {
    exportRef.current = handleExport;
  });
  useEffect(() => {
    if (!exportRequest || variant !== 'embed' || download === 'none') return;
    void exportRef.current(exportRequest.format);
  }, [exportRequest, variant, download]);

  const goHome = useCallback(() => {
    if (isAuthenticated) {
      navigateToStudio(meta.id, activePageId);
    } else {
      router.push(loginHref());
    }
  }, [isAuthenticated, router, meta.id, activePageId]);

  return (
    <AicserUi>
    <div
      className={`shared-dashboard-container ${hideChrome ? 'embed-chrome-hidden' : ''}`}
      id="dashboard-viewer-root"
    >
      {!hideChrome && (
        <header className="shared-dashboard-header no-print">
          <div className="shared-dashboard-header-left">
            <button type="button" className="shared-dashboard-logo-btn" onClick={goHome} aria-label={t('go_home')}>
              {meta.brand?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img className="shared-dashboard-brand-logo" src={meta.brand.logoUrl} alt={meta.brand.name || ''} />
              ) : meta.brand?.name ? (
                <span className="shared-dashboard-brand-name">{meta.brand.name}</span>
              ) : (
                <AicserLogo size={32} showText />
              )}
            </button>
            <div className="shared-dashboard-header-divider" aria-hidden />
            <div className="shared-dashboard-title-block">
              <h1 className="shared-dashboard-title">{meta.title}</h1>
              {meta.description ? <p className="shared-dashboard-subtitle">{meta.description}</p> : null}
            </div>
          </div>
          <div className="shared-dashboard-header-right">
            {views ? (
              <DashboardViewsMenu
                dashboardId={dashboardId}
                getState={views.getState}
                applyState={views.applyState}
                canShare={false}
                ready={views.ready}
                initialViewId={views.initialViewId}
                openDefault={views.openDefault}
              />
            ) : null}
            <DataFreshnessBadge dashboardId={dashboardId} refreshKey={refreshing} />
            {onManualRefresh && (
              <div className="shared-dashboard-refresh-wrap">
                <DropdownMenu>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="icon-only-btn shared-dashboard-refresh-trigger"
                          disabled={refreshing}
                          aria-haspopup="menu"
                          aria-label={td('refresh_menu_aria')}
                        >
                          {refreshing ? <Spinner /> : <RefreshCw />}
                        </Button>
                      </DropdownMenuTrigger>
                    </TooltipTrigger>
                    <TooltipContent>
                      {lastRefreshedLabel
                        ? `${td('refresh_data')} · ${lastRefreshedLabel}`
                        : td('refresh_data')}
                    </TooltipContent>
                  </Tooltip>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem disabled={refreshing} onSelect={() => onManualRefresh?.()}>
                      <RefreshCw />
                      {td('refresh_now_action')}
                    </DropdownMenuItem>
                    {onAutoRefreshIntervalChange ? (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuRadioGroup
                          value={`interval:${autoRefreshMinutes}`}
                          onValueChange={(key) => {
                            const minutes = Number(key.slice('interval:'.length));
                            if (!Number.isNaN(minutes)) onAutoRefreshIntervalChange(minutes);
                          }}
                        >
                          {AUTO_REFRESH_INTERVAL_OPTIONS.map((minutes) => (
                            <DropdownMenuRadioItem key={minutes} value={`interval:${minutes}`}>
                              {minutes === 0 ? td('refresh_auto_off') : td('refresh_auto_every', { minutes })}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                      </>
                    ) : null}
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            )}
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      className="shared-dashboard-theme-btn"
                      disabled={exportBusy}
                      aria-label={t('export_menu')}
                      aria-haspopup="menu"
                    >
                      {exportBusy ? <Spinner /> : <Download />}
                    </button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>{t('export_menu_tooltip')}</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                <DropdownMenuItem disabled={exportBusy} onSelect={() => void handleExport('png')}>
                  <Image />
                  {menuItemWithDescription(t('export_png'), t('export_png_desc'))}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={exportBusy} onSelect={() => void handleExport('pdf')}>
                  <FileText />
                  {menuItemWithDescription(t('export_pdf'), t('export_pdf_desc'))}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={exportBusy} onSelect={() => void handleExport('print')}>
                  <Printer />
                  {menuItemWithDescription(t('export_print'), t('export_print_desc'))}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <button
              type="button"
              className="shared-dashboard-theme-btn"
              onClick={() => setIsDarkMode(!isDarkMode)}
              aria-label={isDarkMode ? t('light_mode') : t('dark_mode')}
            >
              {isDarkMode ? <Sun /> : <Moon />}
            </button>
            {isAuthenticated && (
              <button type="button" className="shared-dashboard-go-to-base-btn" onClick={goHome}>
                <LayoutGrid />
                <span className="btn-label">{t('go_to_studio')}</span>
              </button>
            )}
          </div>
        </header>
      )}

      {showEmbedDownload ? (
        <div className="embed-download-trigger no-print">
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="icon-sm"
                    variant="outline"
                    className="rounded-full"
                    disabled={exportBusy}
                    aria-label={t('export_menu')}
                    aria-haspopup="menu"
                  >
                    {exportBusy ? <Spinner /> : <Download />}
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{t('export_menu')}</TooltipContent>
            </Tooltip>
            <DropdownMenuContent align="end">
              <DropdownMenuItem disabled={exportBusy} onSelect={() => void handleExport('png')}>
                <Image />
                {menuItemWithDescription(t('export_png'), t('export_png_desc'))}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={exportBusy} onSelect={() => void handleExport('pdf')}>
                <FileText />
                {menuItemWithDescription(t('export_pdf'), t('export_pdf_desc'))}
              </DropdownMenuItem>
              {embedCsvWidgets.length > 0 ? (
                <DropdownMenuGroup>
                  <DropdownMenuLabel>{t('embed_download_data')}</DropdownMenuLabel>
                  {embedCsvWidgets.map((w) => (
                    <DropdownMenuItem
                      key={w.id}
                      onSelect={() => {
                        try {
                          exportCSV(w.chartData, w.title || 'chart-data', w);
                        } catch (err) {
                          message.error(plainError(err, t('export_failed')));
                        }
                      }}
                    >
                      <FileSpreadsheet />
                      {w.title}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      ) : null}

      <main className="shared-dashboard-content">
        {(meta.keyInsight || meta.storyArc || widgetInsights.length > 0) && (
          <DashboardExecutiveBanner
            keyInsight={meta.keyInsight}
            storyArc={meta.storyArc}
            widgetInsights={widgetInsights}
            dashboardId={dashboardId}
          />
        )}

        <div className="shared-dashboard-toolbar no-print">
          {nav.style === 'tabs' && nav.home ? (
            <Button size="sm" variant={onHome ? 'default' : 'ghost'} onClick={() => selectPlace(HOME_PAGE_ID)}>
              <LayoutGrid />
              {td('nav_home')}
            </Button>
          ) : null}
          {nav.style === 'tabs' && (
            <DashboardPageTabs
              pages={pages}
              activePageId={onHome ? null : activePageId}
              onSelect={selectPlace}
              onCreate={async () => {}}
              onRename={async () => {}}
              onDelete={async () => {}}
              readOnly
            />
          )}

          {hasConfiguredFilters ? (
            <div className="shared-dashboard-filters">
              <DashboardFilterPanel
                filters={combinedFiltersConfig}
                runtimeFilters={runtimeFilters}
                onChange={onRuntimeFiltersChange}
                parameters={parameters}
                parameterValues={parameterValues}
                onParameterChange={onParameterChange}
                loadParameterOptions={loadParameterOptions}
                fetchOptions={fetchFilterOptions}
                fetchFieldStats={fetchFilterFieldStats}
                onClearAll={() => onRuntimeFiltersChange([])}
                onRefresh={onManualRefresh}
                refreshing={refreshing}
              />
            </div>
          ) : null}
        </div>

        <div className="shared-dashboard-active-filters no-print">
          <ActiveFilterChips runtimeFilters={runtimeFilters} onChange={onRuntimeFiltersChange} />
        </div>

        {dataFreshnessHint && (
          <p className="dashboard-data-freshness no-print" role="status">
            {t('data_as_of', { when: dataFreshnessHint })}
          </p>
        )}

        {nav.style === 'side' ? (
          <DashboardNavChips summaries={summaries} activeId={activePlace} showHome={nav.home} onSelect={selectPlace} />
        ) : null}
        <div className={`dashboard-workspace dashboard-workspace-viewer${nav.style === 'side' ? ' dashboard-app-layout' : ''}`}>
          {nav.style === 'side' ? (
            <DashboardAppNav summaries={summaries} activeId={activePlace} showHome={nav.home} onSelect={selectPlace} />
          ) : null}
          <div className={`dashboard-workspace-main${nav.style === 'side' ? ' dashboard-app-layout__main' : ''}`}>
            {onHome ? (
              <DashboardHome description={meta.description} summaries={summaries} onOpen={selectPlace} />
            ) : (
            <DashboardPaletteProvider palette={meta.colorPalette}>
              <DashboardViewerGrid
                widgets={widgets}
                layout={layout}
                dashboardId={dashboardId}
                runtimeFilters={runtimeFilters}
                onCrossFilter={onCrossFilter}
                onRetryWidget={onRetryWidget}
                onClearDateFilters={() => onRuntimeFiltersChange(runtimeFilters.filter((f) => !isDateRuntimeFilter(f)))}
                refreshing={refreshing}
                canvasMinHeight={hideChrome ? '100vh' : 'auto'}
                hideFilterChips
              />
              {nav.style !== 'none' && pages.length > 1 ? (
                <PagerFooter
                  pages={pages}
                  activePageId={activePageId}
                  onSelect={selectPlace}
                  showHome={nav.home}
                />
              ) : null}
            </DashboardPaletteProvider>
            )}
          </div>
        </div>
      </main>
    </div>
    </AicserUi>
  );
}

/** Previous and next page at the end of a page, so a reader can go through it like a report. */
function PagerFooter({
  pages,
  activePageId,
  onSelect,
  showHome,
}: {
  pages: DashboardPageItem[];
  activePageId: string | null;
  onSelect: (id: string) => void;
  showHome: boolean;
}) {
  const td = useTranslations('dashboards');
  const at = Math.max(0, pages.findIndex((p) => p.id === activePageId));
  const prev = pages[at - 1];
  const next = pages[at + 1];
  return (
    <nav className="dashboard-pager no-print" aria-label={td('nav_pages')}>
      {prev ? (
        <Button variant="ghost" onClick={() => onSelect(prev.id)}>
          <ChevronLeft />
          {prev.name}
        </Button>
      ) : showHome ? (
        <Button variant="ghost" onClick={() => onSelect(HOME_PAGE_ID)}>
          <LayoutGrid />
          {td('nav_home')}
        </Button>
      ) : (
        <span />
      )}
      <span className="dashboard-pager__count">{td('nav_page_of', { n: at + 1, total: pages.length })}</span>
      {next ? (
        <Button variant="ghost" onClick={() => onSelect(next.id)}>
          {next.name} <ChevronRight />
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}

export function DashboardViewerError({
  title,
  message: msg,
  onAction,
  actionLabel,
}: {
  title: string;
  message: string;
  onAction: () => void;
  actionLabel?: string;
}) {
  const t = useTranslations('dashboard_viewer');
  return (
    <div className="shared-dashboard-error">
      <div className="shared-dashboard-error-icon">
        <CircleAlert />
      </div>
      <div className="shared-dashboard-error-title">{title}</div>
      <div className="shared-dashboard-error-message">{msg}</div>
      <button type="button" className="shared-dashboard-back-btn" onClick={onAction}>
        {actionLabel || t('go_home')}
      </button>
    </div>
  );
}

export { ViewerLoading };

export default DashboardViewerShell;

'use client';

import { DataFreshnessBadge } from './DataFreshnessBadge';
import { clearFiltersWithUndo } from '../utils/undoableFilterClear';
import React, { useEffect } from 'react';
import { Eraser, Filter, Minimize2, RefreshCw, Settings } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { DashboardFilter, DashboardParameter, DashboardSavedView, DashboardViewState } from '@/types/dashboard';
import { DashboardViewsMenu } from './DashboardViewsMenu';
import { DashboardPageTabs, type DashboardPageItem } from './DashboardPageTabs';
import type { RuntimeFilter } from '../utils/filterOperators';
import { countActiveFilterFields } from '../utils/filterOperators';
import { DashboardFiltersManageModal, type DataSourceSchema } from './DashboardFiltersManageModal';
import type { FilterFieldConflict } from '../utils/filterConflicts';
import type { LayoutPreset } from './LayoutPresetsMenu';
import { DashboardStyleMenu } from './DashboardStyleMenu';
import { DashboardDataModelButton } from './DashboardDataModelButton';
import { OverflowMenuButton } from './OverflowMenuButton';
import type { ChartPaletteId } from '../utils/chartPaletteCatalog';
import { AUTO_REFRESH_INTERVAL_OPTIONS } from '../hooks/useDashboardRefresh';

type Props = {
  pages: DashboardPageItem[];
  activePageId: string | null;
  defaultPageId?: string | null;
  pageTabProps: Omit<
    React.ComponentProps<typeof DashboardPageTabs>,
    'pages' | 'activePageId' | 'defaultPageId' | 'embedded'
  >;
  globalFiltersConfig: DashboardFilter[];
  pageFiltersConfig?: DashboardFilter[];
  combinedFiltersConfig?: DashboardFilter[];
  runtimeFilters: RuntimeFilter[];
  onRuntimeFiltersChange: (filters: RuntimeFilter[]) => void;
  filtersPanelOpen: boolean;
  onFiltersPanelOpenChange: (open: boolean) => void;
  filtersEditorOpen: boolean;
  onFiltersEditorOpenChange: (open: boolean) => void;
  pageFiltersEditorOpen?: boolean;
  onPageFiltersEditorOpenChange?: (open: boolean) => void;
  onSavePageFilters?: (filters: DashboardFilter[]) => Promise<void>;
  dataSourceOptions: { value: string; label: string }[];
  tableOptionsBySource?: Record<string, { value: string; label: string }[]>;
  widgetScopeOptions?: { value: string; label: string }[];
  filterFieldConflicts?: FilterFieldConflict[];
  dataSourcesForFilters?: DataSourceSchema[];
  dashboardId?: string;
  studioWidgets?: import('../stores/useDashboardStore').WidgetInstance[];
  onSaveGlobalFilters: (filters: DashboardFilter[]) => Promise<void>;
  parameters?: DashboardParameter[];
  onSaveParameters?: (parameters: DashboardParameter[]) => Promise<void>;
  /** Saved views (shown once the dashboard's own state has loaded). */
  views?: {
    getState: () => DashboardViewState;
    applyState: (state: DashboardViewState) => void;
    ready: boolean;
    initialViewId?: string | null;
    openDefault?: boolean;
    onViewApplied?: (view: DashboardSavedView | null) => void;
  };
  fetchFilterOptions: (field: string, dataSourceId: string, ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }) => Promise<unknown>;
  widgetCount: number;
  onApplyLayoutPreset?: (preset: LayoutPreset) => void;
  onResetLayout?: () => void;
  hideLayout?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  /** Clears active runtime filter values (distinct from onResetLayout, which
   * resets widget positions) -- rendered right beside the filter toggle so
   * both filter-related actions live together instead of the clear button
   * sitting in a separate filter-values toolbar elsewhere on the page. */
  onClearFilters?: () => void;
  lastRefreshedLabel?: string;
  autoRefreshMinutes?: number;
  onAutoRefreshIntervalChange?: (minutes: number) => void;
  dashboardColorPalette?: ChartPaletteId | string;
  onDashboardColorPaletteChange?: (paletteId: ChartPaletteId) => void;
  /** View mode — apply filters only; hide configure/manage affordances. */
  readOnly?: boolean;
  /** Fullscreen presentation — minimal chrome: pages, refresh, runtime filters, exit. */
  presentationMode?: boolean;
  presentationTitle?: string;
  presentationSubtitle?: string;
  onExitPresentation?: () => void;
  dataSourceIds?: string[];
};

export function StudioContextBar({
  pages,
  activePageId,
  defaultPageId,
  pageTabProps,
  globalFiltersConfig,
  pageFiltersConfig = [],
  combinedFiltersConfig,
  runtimeFilters,
  onRuntimeFiltersChange,
  filtersPanelOpen,
  onFiltersPanelOpenChange,
  filtersEditorOpen,
  onFiltersEditorOpenChange,
  pageFiltersEditorOpen = false,
  onPageFiltersEditorOpenChange,
  onSavePageFilters,
  dataSourceOptions,
  tableOptionsBySource = {},
  widgetScopeOptions = [],
  filterFieldConflicts = [],
  dataSourcesForFilters = [],
  dashboardId,
  studioWidgets = [],
  onSaveGlobalFilters,
  parameters = [],
  onSaveParameters,
  views,
  fetchFilterOptions,
  widgetCount,
  onApplyLayoutPreset,
  onResetLayout,
  hideLayout = false,
  onRefresh,
  refreshing = false,
  onClearFilters,
  lastRefreshedLabel,
  autoRefreshMinutes = 0,
  onAutoRefreshIntervalChange,
  dashboardColorPalette = 'default',
  onDashboardColorPaletteChange,
  readOnly = false,
  presentationMode = false,
  presentationTitle,
  presentationSubtitle,
  onExitPresentation,
  dataSourceIds = [],
}: Props) {
  const t = useTranslations('dashboards');

  const activeFiltersConfig = combinedFiltersConfig ?? globalFiltersConfig;
  const hasConfiguredFilters = activeFiltersConfig.length > 0 || parameters.length > 0;
  const activeFilterCount = countActiveFilterFields(runtimeFilters);
  const canEditPageFilters = Boolean(activePageId && onSavePageFilters && pages.length > 0);

  useEffect(() => {
    if (readOnly && hasConfiguredFilters) {
      onFiltersPanelOpenChange(true);
    }
  }, [readOnly, hasConfiguredFilters, onFiltersPanelOpenChange]);

  const clearActive = () =>
    clearFiltersWithUndo(runtimeFilters, onRuntimeFiltersChange, {
      cleared: t('filters_cleared'),
      undo: t('undo'),
    });

  const onRefreshKey = (key: string) => {
    if (key === '__refresh_now__') {
      onRefresh?.();
      return;
    }
    if (key.startsWith('interval:') && onAutoRefreshIntervalChange) {
      const minutes = Number(key.slice('interval:'.length));
      if (!Number.isNaN(minutes)) onAutoRefreshIntervalChange(minutes);
    }
  };

  const refreshTip = lastRefreshedLabel ? `${t('refresh_data')} · ${lastRefreshedLabel}` : t('refresh_data');

  return (
    <AicserUi>
    <div className={`studio-context${presentationMode ? ' studio-context-presentation' : ''}`}>
      <div className="studio-context-row flex items-center justify-between gap-3 flex-wrap">
        {presentationMode && presentationTitle ? (
          <div className="studio-context-presentation-identity min-w-0">
            <div className="studio-context-presentation-title" title={presentationTitle}>
              {presentationTitle}
            </div>
            {presentationSubtitle?.trim() ? (
              <div className="studio-context-presentation-subtitle" title={presentationSubtitle}>
                {presentationSubtitle.trim()}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="studio-context-pages flex-1 min-w-0">
          <DashboardPageTabs
            pages={pages}
            activePageId={activePageId}
            defaultPageId={defaultPageId}
            embedded
            {...pageTabProps}
          />
        </div>

        <div className="studio-context-actions flex items-center gap-2 shrink-0">
          {dashboardId && !presentationMode ? <DataFreshnessBadge dashboardId={dashboardId} refreshKey={refreshing} /> : null}
          {onRefresh && !presentationMode && (
            <div className="studio-refresh-group flex items-center gap-1.5 shrink-0">
              <DropdownMenu>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="icon-only-btn"
                        disabled={refreshing}
                        aria-haspopup="menu"
                        aria-label={t('refresh_menu_aria')}
                      >
                        {refreshing ? <Spinner /> : <RefreshCw />}
                      </Button>
                    </DropdownMenuTrigger>
                  </TooltipTrigger>
                  <TooltipContent>{refreshTip}</TooltipContent>
                </Tooltip>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem disabled={refreshing} onSelect={() => onRefreshKey('__refresh_now__')}>
                    <RefreshCw /> {t('refresh_now_action')}
                  </DropdownMenuItem>
                  {onAutoRefreshIntervalChange ? (
                    <>
                      <DropdownMenuSeparator />
                      <DropdownMenuRadioGroup value={`interval:${autoRefreshMinutes}`} onValueChange={onRefreshKey}>
                        {AUTO_REFRESH_INTERVAL_OPTIONS.map((minutes) => (
                          <DropdownMenuRadioItem key={minutes} value={`interval:${minutes}`}>
                            {minutes === 0 ? t('refresh_auto_off') : t('refresh_auto_every', { minutes })}
                          </DropdownMenuRadioItem>
                        ))}
                      </DropdownMenuRadioGroup>
                    </>
                  ) : null}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          {!presentationMode && views && dashboardId ? (
            <DashboardViewsMenu
              dashboardId={dashboardId}
              getState={views.getState}
              applyState={views.applyState}
              canShare={!readOnly}
              ready={views.ready}
              initialViewId={views.initialViewId}
              openDefault={views.openDefault}
              onViewApplied={views.onViewApplied}
            />
          ) : null}

          {!presentationMode && (hasConfiguredFilters || !readOnly) && (
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger asChild>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className={`icon-only-btn${filtersPanelOpen && hasConfiguredFilters ? ' icon-only-btn--primary' : ''}`}
                      aria-label={t('filter_verb')}
                    >
                      <span className="relative">
                        <Filter />
                        {activeFilterCount > 0 ? (
                          <Badge className="absolute -top-2 -right-2 h-4 min-w-4 px-1">{activeFilterCount}</Badge>
                        ) : null}
                      </span>
                    </Button>
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent>{t('filter_verb')}</TooltipContent>
              </Tooltip>
              <DropdownMenuContent align="end">
                {hasConfiguredFilters ? (
                  <DropdownMenuItem onSelect={() => onFiltersPanelOpenChange(!filtersPanelOpen)}>
                    {!readOnly ? <Filter /> : null}
                    {filtersPanelOpen ? t('hide_filters') : t('show_filters')}
                  </DropdownMenuItem>
                ) : null}
                {!readOnly ? (
                  <DropdownMenuItem onSelect={() => { onPageFiltersEditorOpenChange?.(false); onFiltersEditorOpenChange(true); }}>
                    <Settings />
                    {hasConfiguredFilters ? t('manage_filters') : t('filter_tooltip_configure')}
                  </DropdownMenuItem>
                ) : null}
                {!readOnly && canEditPageFilters ? (
                  <DropdownMenuItem onSelect={() => { onPageFiltersEditorOpenChange?.(true); onFiltersEditorOpenChange(true); }}>
                    <Settings />
                    {t('manage_page_filters')}
                  </DropdownMenuItem>
                ) : null}
                {activeFilterCount > 0 ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={clearActive}>{t('clear_filters')}</DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {onClearFilters && !presentationMode && activeFilterCount > 0 && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="icon-only-btn"
                  onClick={onClearFilters}
                  aria-label={t('clear_filters')}
                >
                  <Eraser />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('clear_filters')}</TooltipContent>
            </Tooltip>
          )}

          <>
            {!presentationMode && !readOnly && onDashboardColorPaletteChange ? (
              <DashboardStyleMenu
                currentPalette={dashboardColorPalette}
                hideLayout={hideLayout}
                widgetCount={widgetCount}
                widgets={studioWidgets}
                onApplyLayoutPreset={onApplyLayoutPreset}
                onResetLayout={onResetLayout}
                onPaletteChange={onDashboardColorPaletteChange}
              />
            ) : null}
          </>

          {presentationMode && onExitPresentation ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="icon-only-btn"
                  onClick={onExitPresentation}
                  aria-label={t('exit_fullscreen')}
                >
                  <Minimize2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('exit_fullscreen')}</TooltipContent>
            </Tooltip>
          ) : null}

          {!readOnly ? (
          <DashboardFiltersManageModal
            open={filtersEditorOpen || pageFiltersEditorOpen}
            onClose={() => {
              onFiltersEditorOpenChange(false);
              onPageFiltersEditorOpenChange?.(false);
            }}
            initialTab={pageFiltersEditorOpen ? 'page' : 'global'}
            globalFilters={globalFiltersConfig}
            pageFilters={pageFiltersConfig}
            onSaveGlobal={onSaveGlobalFilters}
            onSavePage={onSavePageFilters}
            canEditPageFilters={canEditPageFilters}
            dataSourceOptions={dataSourceOptions}
            tableOptionsBySource={tableOptionsBySource}
            widgetScopeOptions={widgetScopeOptions}
            dataSources={dataSourcesForFilters}
            dashboardId={dashboardId}
            widgets={studioWidgets}
            parameters={parameters}
            onSaveParameters={onSaveParameters}
          />
          ) : null}
        </div>
      </div>
    </div>
    </AicserUi>
  );
}

export default StudioContextBar;

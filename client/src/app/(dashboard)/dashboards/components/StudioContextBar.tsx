'use client';

import { DataFreshnessBadge } from './DataFreshnessBadge';
import React from 'react';
import { Minimize2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { DashboardFilter, DashboardParameter, DashboardSavedView, DashboardViewState } from '@/types/dashboard';
import { DashboardViewsMenu } from './DashboardViewsMenu';
import { DashboardPageTabs, type DashboardPageItem } from './DashboardPageTabs';
import type { RuntimeFilter } from '../utils/filterOperators';
import { DashboardFiltersManageModal, type DataSourceSchema } from './DashboardFiltersManageModal';
import type { FilterFieldConflict } from '../utils/filterConflicts';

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
  fetchFilterOptions: (
    field: string,
    dataSourceId: string,
    ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }
  ) => Promise<unknown>;
  refreshing?: boolean;
  /** View mode — apply filters only; hide configure/manage affordances. */
  readOnly?: boolean;
  /** Fullscreen presentation — minimal chrome: pages, refresh, runtime filters, exit. */
  presentationMode?: boolean;
  presentationTitle?: string;
  presentationSubtitle?: string;
  onExitPresentation?: () => void;
};

export function StudioContextBar({
  pages,
  activePageId,
  defaultPageId,
  pageTabProps,
  globalFiltersConfig,
  pageFiltersConfig = [],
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
  refreshing = false,
  readOnly = false,
  presentationMode = false,
  presentationTitle,
  presentationSubtitle,
  onExitPresentation,
}: Props) {
  const t = useTranslations('dashboards');

  const canEditPageFilters = Boolean(activePageId && onSavePageFilters && pages.length > 0);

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
            {dashboardId && !presentationMode ? (
              <DataFreshnessBadge dashboardId={dashboardId} refreshKey={refreshing} />
            ) : null}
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

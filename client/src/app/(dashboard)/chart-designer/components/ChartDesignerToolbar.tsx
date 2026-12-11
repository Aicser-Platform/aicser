'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  BarChart3, Blocks, Columns2, Copy, Download, FileSpreadsheet, FileText, Globe, History, Image, LayoutDashboard,
  Link, Maximize2, MoreHorizontal, Share2, Table2, Trash2, TrendingUp,
} from 'lucide-react';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuSub,
  DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Input } from '@/components/aicser-ui/input';
import { Label } from '@/components/aicser-ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { notify as message } from '@/lib/ui/notify';
import { AssetHistoryDrawer } from '@/components/history/AssetHistoryDrawer';
import { ADD_TO_DASHBOARD_EVENT, TRASH_CHART_EVENT } from './chartDesignerEvents';
import { useTranslations } from 'next-intl';
import PublishToFeedModal from '@/components/Feed/PublishToFeedModal';
import { buildChartSnapshotPayload } from '@/app/(dashboard)/feed/utils/buildFeedSnapshotPayload';
import { formatFeedPublishError } from '@/components/Feed/feedPublishUtils';
import { menuItemWithDescription } from '@/components/Feed/MenuItemWithDescription';
import { useAuthStore as useAuth } from '@/stores/useAuthStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { EmbedDialog } from '@/components/embed/EmbedDialog';
import { ShareDialog } from '@/components/share/ShareDialog';
import type { ChartDesignerWidget } from '../stores/useChartDesignerStore';
import { useChartDesignerStore } from '../stores/useChartDesignerStore';
import { chartDescription, chartSource } from '../../dashboards/utils/chartAnnotations';
import { InlineText } from '../../dashboards/components/InlineText';
import { emitWidgetOptionsPatch } from '../../dashboards/widgets/inlineEditEvents';
import { copyChartData, exportCSV, exportExcel } from '../../dashboards/services/exportChartDataService';
import { exportChartByWidget } from '../../dashboards/services/exportChartImageService';

interface ChartDesignerToolbarProps {
  selectedWidget: ChartDesignerWidget | null;
  /** The canvas shows the chart, the data behind it, or both split. */
  view?: 'chart' | 'data' | 'both';
  onViewChange?: (view: 'chart' | 'data' | 'both') => void;
  /** Show the chart as viewers see it, without the editor. */
  onPreview?: () => void;
}

export function ChartDesignerToolbar({ selectedWidget, view = 'chart', onViewChange, onPreview }: ChartDesignerToolbarProps) {
  const t = useTranslations('chart_designer');
  const tDash = useTranslations('dashboards');
  const tf = useTranslations('feed_publish');

  const { user } = useAuth();
  const currentProject = useProjectStore((s) => s.currentProject);
  const projectId = currentProject?.id != null ? String(currentProject.id) : undefined;
  const organizationId =
    currentProject?.organization_id ||
    (currentProject as { organizationId?: string } | null)?.organizationId ||
    undefined;

  const saveChart = useChartDesignerStore((s) => s.saveChart);
  const [historyChartId, setHistoryChartId] = useState<string | null>(null);
  const updateChartAndFetchData = useChartDesignerStore((s) => s.updateChartAndFetchData);
  const isSaving = useChartDesignerStore((s) => s.isSaving);
  const duplicateWidget = useChartDesignerStore((s) => s.duplicateWidget);

  const [publishOpen, setPublishOpen] = useState(false);
  const [publishChartId, setPublishChartId] = useState<string | undefined>();
  const [publishTitle, setPublishTitle] = useState('');
  const [publishPreviewMetadata, setPublishPreviewMetadata] = useState<Record<string, unknown> | undefined>();
  const [publishSnapshotPayload, setPublishSnapshotPayload] = useState<Record<string, unknown> | undefined>();
  const [publishCaptureSelector, setPublishCaptureSelector] = useState<string | undefined>();
  const [preparing, setPreparing] = useState(false);
  const [embedChartId, setEmbedChartId] = useState<string | null>(null);
  const [shareChartId, setShareChartId] = useState<string | null>(null);
  const tShare = useTranslations('share_links');
  const [titleDraft, setTitleDraft] = useState('');

  useEffect(() => {
    setTitleDraft(selectedWidget?.title?.trim() || '');
  }, [selectedWidget?.id, selectedWidget?.title]);

  const commitTitle = useCallback(() => {
    if (!selectedWidget) return;
    const next = titleDraft.trim() || t('untitled_chart');
    if (next !== (selectedWidget.title || '')) {
      // Persist title to library/dashboard chart — local-only update was lost on reload.
      void updateChartAndFetchData(selectedWidget.id, { title: next });
    }
  }, [selectedWidget, titleDraft, t, updateChartAndFetchData]);

  const ensureChartId = useCallback(async (): Promise<string | undefined> => {
    if (!selectedWidget) return undefined;
    if (selectedWidget.chartId) return String(selectedWidget.chartId);
    if (!user?.id) {
      message.warning(t('share_login_required'));
      return undefined;
    }
    const savedId = await saveChart(selectedWidget, user.id);
    if (!savedId) {
      message.error(t('share_save_required'));
      return undefined;
    }
    return savedId;
  }, [saveChart, selectedWidget, t, user?.id]);

  // Publishing/attaching a chart that's never been pointed at any data at
  // all just spreads its own empty "No data available. Configure the widget
  // in properties." placeholder into the feed - not meaningful content for
  // anyone else, regardless of what title it has. A chart mid-setup (some
  // query fields filled in, still refining) is left alone; this only catches
  // the "brand new widget, nothing touched yet" case.
  const hasConfiguredData = useCallback((widget: ChartDesignerWidget | null) => {
    return Boolean(widget?.chartQuery && Object.keys(widget.chartQuery).length > 0);
  }, []);

  const handleShareToFeed = useCallback(async () => {
    if (!selectedWidget) {
      message.warning(t('share_select_chart'));
      return;
    }
    if (!user?.id) {
      message.warning(t('share_login_required'));
      return;
    }
    if (!hasConfiguredData(selectedWidget)) {
      message.warning(t('share_needs_data'));
      return;
    }

    setPreparing(true);
    try {
      const chartId = await ensureChartId();
      if (!chartId) return;
      setPublishChartId(chartId);
      setPublishTitle(selectedWidget.title?.trim() || t('untitled_chart'));
      setPublishPreviewMetadata({
        previewType: selectedWidget.chartType,
        chartWidget: {
          chartType: selectedWidget.chartType,
          chartData: selectedWidget.chartData,
          chartOptions: selectedWidget.chartOptions,
          chartQuery: selectedWidget.chartQuery,
        },
        ...(selectedWidget.dashboardId ? { dashboardId: String(selectedWidget.dashboardId) } : {}),
      });
      setPublishSnapshotPayload(
        buildChartSnapshotPayload({
          title: selectedWidget.title?.trim() || t('untitled_chart'),
          chartWidget: {
            chartType: selectedWidget.chartType,
            chartData: selectedWidget.chartData,
            chartOptions: selectedWidget.chartOptions,
            chartQuery: selectedWidget.chartQuery,
          },
          sourcePath: '/chart-designer',
          chartId,
          dashboardId: selectedWidget.dashboardId ? String(selectedWidget.dashboardId) : undefined,
        }) as unknown as Record<string, unknown>,
      );
      setPublishCaptureSelector(`[data-widget-id="${selectedWidget.id}"]`);
      setPublishOpen(true);
    } catch (error) {
      message.error(formatFeedPublishError(error, t('share_save_required')));
    } finally {
      setPreparing(false);
    }
  }, [ensureChartId, hasConfiguredData, selectedWidget, t, user?.id]);

  const openShare = useCallback(async () => {
    setPreparing(true);
    try {
      const chartId = await ensureChartId();
      if (chartId) setShareChartId(chartId);
    } finally {
      setPreparing(false);
    }
  }, [ensureChartId]);

  const handleShowEmbed = useCallback(async () => {
    if (!selectedWidget) {
      message.warning(t('share_select_chart'));
      return;
    }
    // An embed shows the saved chart, so save it first
    setPreparing(true);
    try {
      const chartId = await ensureChartId();
      if (chartId) setEmbedChartId(String(chartId));
    } finally {
      setPreparing(false);
    }
  }, [ensureChartId, selectedWidget, t]);

  const dispatchAddToDashboard = useCallback(() => {
    if (!selectedWidget?.chartId) return;
    window.dispatchEvent(
      new CustomEvent(ADD_TO_DASHBOARD_EVENT, { detail: { chartId: String(selectedWidget.chartId) } }),
    );
  }, [selectedWidget?.chartId]);

  const title = selectedWidget?.title?.trim() || t('untitled_chart');

  const handleDownload = async (key: string) => {
    if (!selectedWidget) return;
    const w = selectedWidget as any;
    try {
      if (key === 'copy') {
        const n = await copyChartData(w.chartData, w);
        if (n) message.success(tDash('data_copied', { count: n }));
        else message.info(tDash('view_table_empty'));
      } else if (key === 'csv') exportCSV(w.chartData, title, w);
      else if (key === 'excel') exportExcel(w.chartData, title, w);
      else if (key === 'png' || key === 'png-print' || key === 'svg') {
        await exportChartByWidget(w.id, title, key as 'png' | 'png-print' | 'svg', {
          description: chartDescription(w.chartOptions),
          source: chartSource(w.chartOptions),
        });
      }
    } catch {
      message.error(key === 'copy' ? tDash('copy_failed') : tDash('export_failed'));
    }
  };

  return (
    <>
      <AicserUi>
      <div className="chart-designer-toolbar">
        {selectedWidget ? (
          // Title with its description underneath, as the chart reads on a dashboard.
          <div className="chart-designer-toolbar-meta">
            <Input
              className="chart-designer-toolbar-title border-0"
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={commitTitle}
              onKeyDown={(e) => {
                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              }}
              placeholder={t('untitled_chart')}
              maxLength={120}
            />
            <InlineText
              className="chart-designer-toolbar-description"
              value={typeof selectedWidget.chartOptions?.subtitle === 'string' ? selectedWidget.chartOptions.subtitle : ''}
              placeholder={tDash('inline_add_description')}
              editable
              multiline
              maxLength={500}
              onChange={(v) => emitWidgetOptionsPatch(String(selectedWidget.id), { subtitle: v || undefined })}
            />
          </div>
        ) : (
          <span className="chart-designer-toolbar-title chart-designer-toolbar-title--empty">
            {t('toolbar_no_selection')}
          </span>
        )}
        <div className="chart-designer-toolbar-actions">
          {selectedWidget?.chartData ? (() => {
            const d = selectedWidget.chartData as { x?: unknown[]; categories?: unknown[]; series?: Array<{ data?: unknown[] }> };
            const rows = d.x?.length ?? d.categories?.length ?? d.series?.[0]?.data?.length ?? 0;
            return rows > 0 ? (
              <Badge variant="outline" className="hidden sm:inline-flex tabular-nums text-xs font-normal">
                {t('rows_count', { count: rows })}
              </Badge>
            ) : null;
          })() : null}
          {selectedWidget && ['line', 'area', 'bar'].includes(selectedWidget.chartType) ? (() => {
            const opts = (selectedWidget.chartOptions ?? {}) as Record<string, any>;
            const patch = (next: Record<string, unknown>) => emitWidgetOptionsPatch(String(selectedWidget.id), next);
            const activeCount = [opts.showAverageLine, opts.showTrendLine, opts.showMovingAverage, opts.showForecast].filter(Boolean).length;
            return (
              <Popover>
                <PopoverTrigger asChild>
                  <Button size="sm" variant={activeCount > 0 ? 'secondary' : 'outline'}>
                    <TrendingUp />
                    {t('analytics_button')}
                    {activeCount > 0 ? <Badge variant="outline" className="ml-1 px-1 text-[10px]">{activeCount}</Badge> : null}
                  </Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-72 p-3">
                  <div className="flex flex-col gap-3">
                    <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{t('analytics_title')}</div>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="cd-avg" className="text-sm font-normal">{t('analytics_average')}</Label>
                      <Switch id="cd-avg" checked={Boolean(opts.showAverageLine)} onCheckedChange={(v) => patch({ showAverageLine: v })} />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <Label htmlFor="cd-trend" className="text-sm font-normal">{t('analytics_trendline')}</Label>
                      <Switch id="cd-trend" checked={Boolean(opts.showTrendLine)} onCheckedChange={(v) => patch({ showTrendLine: v })} />
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="cd-ma" className="text-sm font-normal">{t('analytics_moving_avg')}</Label>
                        <Switch id="cd-ma" checked={Boolean(opts.showMovingAverage)} onCheckedChange={(v) => patch({ showMovingAverage: v })} />
                      </div>
                      {opts.showMovingAverage ? (
                        <div className="flex items-center justify-between gap-2 pl-2">
                          <span className="text-xs text-muted-foreground">{t('analytics_window')}</span>
                          <Input
                            type="number"
                            min={2}
                            max={30}
                            className="h-7 w-16 text-right tabular-nums"
                            value={Number(opts.movingAverageWindow) || 3}
                            onChange={(e) => patch({ movingAverageWindow: Math.max(2, Math.min(30, Number(e.target.value) || 3)) })}
                          />
                        </div>
                      ) : null}
                    </div>
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label htmlFor="cd-fc" className="text-sm font-normal">{t('analytics_forecast')}</Label>
                        <Switch id="cd-fc" checked={Boolean(opts.showForecast)} onCheckedChange={(v) => patch({ showForecast: v })} />
                      </div>
                      {opts.showForecast ? (
                        <div className="flex flex-col gap-1.5 pl-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs text-muted-foreground">{t('analytics_periods')}</span>
                            <Input
                              type="number"
                              min={1}
                              max={24}
                              className="h-7 w-16 text-right tabular-nums"
                              value={Number(opts.forecastPeriods) || 6}
                              onChange={(e) => patch({ forecastPeriods: Math.max(1, Math.min(24, Number(e.target.value) || 6)) })}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            <Label htmlFor="cd-fc-ci" className="text-xs font-normal text-muted-foreground">{t('analytics_confidence')}</Label>
                            <Switch id="cd-fc-ci" checked={opts.forecastConfidence !== false} onCheckedChange={(v) => patch({ forecastConfidence: v })} />
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </PopoverContent>
              </Popover>
            );
          })() : null}
          {selectedWidget && onViewChange ? (
            <Segmented
              size="sm"
              label={tDash('view_chart')}
              value={view}
              onChange={(v) => onViewChange(v as 'chart' | 'data' | 'both')}
              options={[
                { value: 'chart', label: <BarChart3 aria-label={tDash('view_chart')} /> },
                { value: 'data', label: <Table2 aria-label={tDash('view_data')} /> },
                { value: 'both', label: <Columns2 aria-label={t('view_both')} /> },
              ]}
            />
          ) : null}
          {onPreview ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" aria-label={t('full_screen')} onClick={onPreview} disabled={!selectedWidget}>
                  <Maximize2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('full_screen')}</TooltipContent>
            </Tooltip>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="outline" className="chart-designer-toolbar-share" disabled={!selectedWidget || preparing || isSaving}>
                {(preparing || isSaving) ? <Spinner /> : <Share2 />}
                {t('share')}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem onSelect={() => void openShare()}>
                <Link />
                {menuItemWithDescription(tShare('open'), tShare('open_desc'))}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selectedWidget?.chartId} onSelect={dispatchAddToDashboard}>
                <LayoutDashboard />
                {t('add_to_dashboard')}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void handleShareToFeed()}>
                <Share2 />
                {menuItemWithDescription(tf('share_to_feed'), tf('share_to_feed_desc'))}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {/* Publish: a public link and embed code anyone can open without signing in. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button size="sm" disabled={!selectedWidget || !hasConfiguredData(selectedWidget)} onClick={() => void handleShowEmbed()}>
                <Globe />
                {t('publish')}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('publish_tooltip')}</TooltipContent>
          </Tooltip>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="icon-sm" aria-label={t('more_actions')} disabled={!selectedWidget}>
                <MoreHorizontal />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem disabled={!selectedWidget?.chartData} onSelect={() => void handleDownload('copy')}>
                <Copy />
                {tDash('menu_copy_data')}
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger disabled={!selectedWidget?.chartData}>
                  <Download />
                  {tDash('menu_download')}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  <DropdownMenuItem onSelect={() => void handleDownload('csv')}><FileText />{tDash('menu_download_csv')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload('excel')}><FileSpreadsheet />{tDash('menu_download_excel')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload('png')}><Image />{tDash('menu_download_png')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload('png-print')}><Image />{tDash('menu_download_png_print')}</DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => void handleDownload('svg')}><Image />{tDash('menu_download_svg')}</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!selectedWidget} onSelect={() => selectedWidget && duplicateWidget(selectedWidget.id)}>
                <Blocks />
                {t('duplicate_chart')}
              </DropdownMenuItem>
              <DropdownMenuItem disabled={!selectedWidget?.chartId} onSelect={() => selectedWidget?.chartId && setHistoryChartId(String(selectedWidget.chartId))}>
                <History />
                {t('history')}
              </DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                disabled={!selectedWidget?.chartId}
                onSelect={() => selectedWidget?.chartId && window.dispatchEvent(new CustomEvent(TRASH_CHART_EVENT, { detail: { chartId: String(selectedWidget.chartId), title } }))}
              >
                <Trash2 />
                {t('move_to_trash')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      </AicserUi>

      {publishChartId && (
        <PublishToFeedModal
          open={publishOpen}
          assetType="chart"
          assetId={publishChartId}
          defaultTitle={publishTitle}
          previewMetadata={publishPreviewMetadata}
          snapshotPayload={publishSnapshotPayload}
          renderMode="snapshot"
          projectId={projectId}
          organizationId={organizationId}
          modalTitle={t('share_to_feed_modal_title')}
          captureSelector={publishCaptureSelector}
          onCancel={() => {
            setPublishOpen(false);
            setPublishChartId(undefined);
            setPublishPreviewMetadata(undefined);
            setPublishSnapshotPayload(undefined);
            setPublishCaptureSelector(undefined);
          }}
        />
      )}

      <ShareDialog
        open={Boolean(shareChartId)}
        onClose={() => setShareChartId(null)}
        kind="chart"
        resourceId={shareChartId}
        title={selectedWidget?.title?.trim() || t('untitled_chart')}
        onAdvancedEmbed={() => {
          setEmbedChartId(shareChartId);
          setShareChartId(null);
        }}
      />
      <EmbedDialog
        open={Boolean(embedChartId)}
        onClose={() => setEmbedChartId(null)}
        scope="chart"
        resourceId={embedChartId}
        name={title}
        title={t('publish_dialog_title', { name: title })}
        iframeHeight={400}
      />
      {/* A restored chart reloads, so every panel shows the version that was put back. */}
      <AssetHistoryDrawer assetType="chart" assetId={historyChartId} onClose={() => setHistoryChartId(null)} onRestored={() => window.location.reload()} />
    </>
  );
}

export default ChartDesignerToolbar;

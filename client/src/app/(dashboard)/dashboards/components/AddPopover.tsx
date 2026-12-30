'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';

/**
 * Everything that can go on a board, from the toolbar's Add: new blocks, charts already in the
 * library, filters and layouts. Click to add at the end, or drag onto the canvas to place it
 * exactly — while dragging, the popover fades so the drop spot shows. Properties keep the right.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { GripVertical, Search, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { useProjectStore } from '@/stores/useProjectStore';
import { chartBuilderService } from '../../chart-designer/services/chartBuilderService';
import { getDashboardChartTypeIcon } from '../Properties/dashboardChartTypeSwitcher';
import { WidgetBlockPicker } from './WidgetBlockPicker';
import { FilterColumnList } from './FilterColumnList';
import { LayoutPresetPicker } from './LayoutPresetPicker';
import { endCanvasDrag, startCanvasDrag } from '../utils/canvasDrag';
import type { WidgetTemplate } from '../widgetTemplates';
import type { DashboardFilter } from '@/types/dashboard';
import type { LayoutPreset } from './LayoutPresetsMenu';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import './AddPopover.css';
import { useUiText } from '@/lib/i18n/uiText';

export type LibraryChart = { chartId: string; title: string; chartType: string };

type Props = {
  widgets: WidgetInstance[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: React.ReactNode;
  onAddBlock: (template: WidgetTemplate) => void;
  onAddChart: (chart: LibraryChart) => void;
  /** Filters already on the dashboard, and the sources a new one can come from. */
  filters: DashboardFilter[];
  dataSourceOptions: { value: string; label: string }[];
  onAddFilter: (filter: DashboardFilter) => void;
  onOpenFilterManager: () => void;
  onApplyLayoutPreset: (preset: LayoutPreset) => void;
  /** Build widgets by describing them (the AI builder in the left rail). */
  onOpenAi: () => void;
};

function SearchField({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  const uiText = useUiText();
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        className="h-7 pr-7 pl-7"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
      />
      {value ? (
        <button type="button" className="absolute top-1/2 right-1.5 -translate-y-1/2 text-muted-foreground" aria-label={uiText("Clear")} onClick={() => onChange('')}>
          <X className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}

function SavedCharts({ widgets, onAdd }: { widgets: WidgetInstance[]; onAdd: (c: LibraryChart) => void }) {
  const t = useTranslations('dashboards_page');
  const projectId = useProjectStore((s) => s.currentProjectId);
  const [charts, setCharts] = useState<LibraryChart[] | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => {
    let alive = true;
    chartBuilderService
      .listCharts(projectId, { detail: 'summary', limit: 200 })
      .then((rows) => {
        if (!alive) return;
        setCharts(rows.map((c) => ({
          chartId: String(c.id),
          title: String(c.name || c.title || t('add_panel_untitled')),
          chartType: String(c.type || c.chartType || c.chart_type || 'bar'),
        })));
      })
      .catch(() => alive && setCharts([]));
    return () => {
      alive = false;
    };
  }, [projectId, t]);

  const onBoard = useMemo(() => new Set(widgets.map((w) => String(w.chartId ?? ''))), [widgets]);
  const shown = (charts ?? []).filter((c) => !q.trim() || c.title.toLowerCase().includes(q.trim().toLowerCase()));

  if (charts === null) return <Spinner />;
  if (!charts.length) return <Empty description={t('add_panel_no_charts')} />;
  return (
    <div className="add-panel__charts">
      <div className="add-panel__search-sticky">
        <SearchField value={q} onChange={setQ} placeholder={t('add_panel_search_charts')} />
      </div>
      <div className="add-panel__content-scroll">
        <ul className="add-panel__chart-list">
          {shown.map((c) => {
            const already = onBoard.has(c.chartId);
            return (
              <li key={c.chartId}>
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      className="add-panel__chart"
                      disabled={already}
                      draggable={!already}
                      onDragStart={(e) => startCanvasDrag(e, { kind: 'chart', chartId: c.chartId, title: c.title, chartType: c.chartType, w: 6, h: 5 })}
                      onDragEnd={endCanvasDrag}
                      onClick={() => onAdd(c)}
                    >
                      <GripVertical className="add-panel__grip size-3.5" aria-hidden />
                      <span className="add-panel__chart-icon" aria-hidden>{getDashboardChartTypeIcon(c.chartType)}</span>
                      <span className="add-panel__chart-title">{c.title}</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="left">{already ? t('add_panel_on_board') : t('add_panel_chart_hint')}</TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

export function AddPopover({
  widgets, open, onOpenChange, children, onAddBlock, onAddChart, filters, dataSourceOptions, onAddFilter, onOpenFilterManager, onApplyLayoutPreset, onOpenAi,
}: Props) {
  const t = useTranslations('dashboards_page');
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState('blocks');
  const [dragging, setDragging] = useState(false);

  // A drag from the popover: fade it (not close it, which would end the drag) and close on drop.
  useEffect(() => {
    if (!open) return;
    const start = () => setDragging(true);
    const end = () => {
      setDragging((was) => {
        if (was) onOpenChange(false);
        return false;
      });
    };
    window.addEventListener('dragstart', start);
    window.addEventListener('dragend', end);
    window.addEventListener('drop', end);
    return () => {
      window.removeEventListener('dragstart', start);
      window.removeEventListener('dragend', end);
      window.removeEventListener('drop', end);
    };
  }, [open, onOpenChange]);

  const done = <A,>(fn: (a: A) => void) => (a: A) => {
    fn(a);
    onOpenChange(false);
  };

  return (
    <Popover open={open} onOpenChange={(next) => { if (!dragging) onOpenChange(next); }}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        className={`add-popover w-[360px] max-w-[calc(100vw-2rem)] p-3${dragging ? ' add-popover-root--dragging' : ''}`}
      >
        <p className="add-panel__hint m-0 text-sm text-muted-foreground">{t('add_panel_hint')}</p>
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList className="w-full">
            <TabsTrigger value="blocks">{t('add_drawer_blocks')}</TabsTrigger>
            <TabsTrigger value="charts">{t('add_panel_saved_charts')}</TabsTrigger>
            <TabsTrigger value="filters">{t('add_drawer_filters')}</TabsTrigger>
            <TabsTrigger value="layouts">{t('add_drawer_layouts')}</TabsTrigger>
          </TabsList>
          <TabsContent value="blocks">
            <div className="add-panel__body">
              <div className="add-panel__search-sticky">
                <SearchField value={search} onChange={setSearch} placeholder={t('search_block_type')} />
              </div>
              <div className="add-panel__content-scroll">
                <WidgetBlockPicker variant="popover" draggable search={search} onSelect={done(onAddBlock)} />
              </div>
            </div>
          </TabsContent>
          <TabsContent value="charts">
            <SavedCharts widgets={widgets} onAdd={done(onAddChart)} />
          </TabsContent>
          <TabsContent value="filters">
            <div className="add-panel__body">
              <div className="add-panel__content-scroll">
                <FilterColumnList
                  widgets={widgets}
                  dataSourceOptions={dataSourceOptions}
                  filters={filters}
                  onPick={done(onAddFilter)}
                  onManage={() => { onOpenChange(false); onOpenFilterManager(); }}
                />
              </div>
            </div>
          </TabsContent>
          <TabsContent value="layouts">
            <div className="add-panel__body">
              <div className="add-panel__content-scroll">
                <LayoutPresetPicker widgets={widgets} onSelect={done(onApplyLayoutPreset)} />
              </div>
            </div>
          </TabsContent>
        </Tabs>
        <div className="add-popover__footer">
          <Button size="sm" className="w-full" onClick={() => { onOpenChange(false); onOpenAi(); }}>
            <AicserAvatar size={16} />
            {t('add_panel_ai')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export default AddPopover;

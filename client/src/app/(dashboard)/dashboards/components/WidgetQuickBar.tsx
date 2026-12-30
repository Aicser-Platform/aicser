'use client';

import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { WidgetInstance } from '../stores/useDashboardStore';
import { buildDashboardChartTypeSwitcherOptions } from '../Properties/dashboardChartTypeSwitcher';
import { chartTypeChangePatch } from '../utils/chartTypeChange';

const NO_VISUAL_TYPES = new Set(['text', 'image', 'embed', 'divider', 'slicer', 'filter']);
/** Nearest ancestor that clips or scrolls vertically (the canvas), else null for the viewport. */
function clippingParent(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if (oy === 'auto' || oy === 'scroll' || oy === 'hidden') return p;
  }
  return null;
}

const STORY_SLOT_KEYS = [
  'story_slot_kpi',
  'story_slot_trend',
  'story_slot_compare',
  'story_slot_share',
  'story_slot_detail',
];

/**
 * Bar on the selected card: the edits people make most (chart type, duplicate, delete, and the rest
 * under ⋯) without opening the side panel. It floats in the card's top-right corner, so selecting a
 * card never moves anything. A card without a title row (text, divider) has no free corner: there the
 * bar sits outside, above the card or below it.
 */
export function WidgetQuickBar({
  widget,
  onUpdate,
  onDuplicate,
  onDelete,
  inside,
  menu,
}: {
  widget: WidgetInstance;
  onUpdate: (patch: Partial<WidgetInstance>) => void;
  onDuplicate: () => void;
  onDelete: () => void;
  /** The card has a title, beside which the bar floats in the corner. */
  inside: boolean;
  /** The card's ⋯ menu. */
  menu?: React.ReactNode;
}) {
  const t = useTranslations('dashboards');
  const tPage = useTranslations('dashboards_page');
  // Outside, it sits above the card; on a top-row card there's no room there (it would slide under the
  // page tabs), so it flips below — as Canva and Figma do.
  const barRef = useRef<HTMLDivElement>(null);
  const [below, setBelow] = useState(false);
  // On a small card only the type's icon and ⋯ (which also duplicates and deletes) show, so the title
  // stays readable.
  const [narrow, setNarrow] = useState(false);
  useLayoutEffect(() => {
    const card = barRef.current?.closest<HTMLElement>('[data-widget-id]');
    if (!inside || !card || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => setNarrow(card.offsetWidth < 360));
    observer.observe(card);
    return () => observer.disconnect();
  }, [inside]);
  useLayoutEffect(() => {
    if (inside) return;
    const bar = barRef.current;
    const card = bar?.closest<HTMLElement>('[data-widget-id]');
    if (!bar || !card) return;
    const scroller = clippingParent(card);
    const check = () => {
      const top = scroller ? scroller.getBoundingClientRect().top : 0;
      setBelow(card.getBoundingClientRect().top - (bar.offsetHeight + 24) < top);
    };
    check();
    const target: HTMLElement | Window = scroller || window;
    target.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    return () => {
      target.removeEventListener('scroll', check);
      window.removeEventListener('resize', check);
    };
  });
  const isVisual = !NO_VISUAL_TYPES.has(String(widget.chartType));

  const typeOptions = useMemo(
    () =>
      buildDashboardChartTypeSwitcherOptions(widget.chartType, widget.chartQuery as never).filter((o) => !o.disabled),
    [widget.chartType, widget.chartQuery]
  );
  const current = typeOptions.find((o) => o.type === widget.chartType);

  const changeType = (nextType: string) => {
    if (nextType === widget.chartType) return;
    const placeholders = STORY_SLOT_KEYS.map((k) => tPage(k as never));
    onUpdate(chartTypeChangePatch(widget, nextType, tPage as never, placeholders));
  };

  return (
    <AicserUi>
      <div
        ref={barRef}
        className={`widget-quickbar no-drag${inside ? '' : below ? ' widget-quickbar--below' : ' widget-quickbar--above'}`}
        role="toolbar"
        aria-label={t('quickbar_label')}
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
      >
        {isVisual && typeOptions.length > 1 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" aria-label={t('quickbar_chart_type')}>
                {current?.icon}{' '}
                {narrow && inside ? null : <span className="widget-quickbar-text">{current?.label}</span>}{' '}
                <ChevronDown />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuRadioGroup value={String(widget.chartType)} onValueChange={changeType}>
                {typeOptions.map((o) => (
                  <DropdownMenuRadioItem key={o.type} value={o.type}>
                    {o.icon} {o.label}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {narrow && inside && menu ? null : (
          <>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" onClick={onDuplicate} aria-label={t('quickbar_duplicate')}>
                  <Copy />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('quickbar_duplicate')}</TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button variant="ghost" size="icon-sm" onClick={onDelete} aria-label={t('quickbar_delete')}>
                  <Trash2 />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{t('quickbar_delete')}</TooltipContent>
            </Tooltip>
          </>
        )}
        {menu}
      </div>
    </AicserUi>
  );
}

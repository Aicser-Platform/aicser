'use client';

import React from 'react';
import { Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { getDrillPath, getInteractionMode } from '../utils/drillDownHelpers';
import { hasDrillThrough } from '../utils/drillThroughHelpers';
import type { WidgetInstance } from '../stores/useDashboardStore';

/** KPI / chrome widgets never show drill interaction chrome. */
const HINT_EXCLUDED = new Set(['stat', 'gauge', 'text', 'divider', 'image', 'slicer', 'filter']);

export function WidgetInteractionHint({ widget }: { widget: WidgetInstance }) {
  const t = useTranslations('dashboards');
  if (HINT_EXCLUDED.has(widget.chartType)) return null;

  const drillPath = getDrillPath(widget);
  const mode = getInteractionMode(widget);
  const drillThrough = hasDrillThrough(widget);

  if (!drillPath.length && !drillThrough && mode === 'cross_filter') {
    return null;
  }

  if (drillPath.length || drillThrough) {
    const lines = [
      drillThrough ? t('hint_drill_through') : t('hint_drill_down'),
      t('hint_shift_cross_filter'),
    ];
    const title = lines.join('\n');
    return (
      <AicserUi>
        <div className="widget-interaction-hint-wrap no-drag">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="widget-interaction-hint-btn"
                aria-label={t('interaction_hint_aria')}
              >
                <Info />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left" className="whitespace-pre-line">{title}</TooltipContent>
          </Tooltip>
        </div>
      </AicserUi>
    );
  }

  return null;
}

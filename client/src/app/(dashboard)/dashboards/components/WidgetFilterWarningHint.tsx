'use client';

import React from 'react';
import { TriangleAlert } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import type { WidgetInstance } from '../stores/useDashboardStore';

/**
 * Small, non-blocking indicator for widget.filterWarnings — e.g. a dashboard
 * filter silently replacing this widget's own saved filter on the same
 * field (see server's detect_filter_overrides). Mirrors
 * WidgetInteractionHint's icon+tooltip pattern; chartData is still valid and
 * rendered normally, so this is a hint, not an error state.
 */
export function WidgetFilterWarningHint({ widget }: { widget: WidgetInstance }) {
  const warnings = widget.filterWarnings;
  if (!warnings || warnings.length === 0) return null;

  const title = warnings.join('\n');
  return (
    <AicserUi>
      <div className="widget-filter-warning-hint-wrap no-drag">
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="widget-filter-warning-hint-btn"
              aria-label={title}
            >
              <TriangleAlert />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="left" className="whitespace-pre-line">{title}</TooltipContent>
        </Tooltip>
      </div>
    </AicserUi>
  );
}

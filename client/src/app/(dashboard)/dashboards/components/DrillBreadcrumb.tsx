'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { WidgetDrillState } from '../utils/drillDownHelpers';

type Props = {
  drillPath: string[];
  drillState: WidgetDrillState;
  onNavigate: (level: number) => void;
  onClear: () => void;
};

export function DrillBreadcrumb({ drillPath, drillState, onNavigate, onClear }: Props) {
  const t = useTranslations('drill_down_navigation_ui');

  if (!drillPath.length || drillState.filters.length === 0) return null;

  return (
    <AicserUi>
      <div
        className="widget-drill-breadcrumb no-drag flex flex-wrap items-center gap-2 border-b border-border px-2 py-1 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="text-muted-foreground">{t('drill_down_navigation')}:</span>
        <nav aria-label={t('drill_down_navigation')} className="flex flex-wrap items-center gap-1">
          <Button variant="link" size="sm" className="h-auto px-0" onClick={() => onNavigate(0)}>
            {drillPath[0]}
          </Button>
          {drillState.filters.map((filter, index) => (
            <React.Fragment key={`${filter.field}-${index}`}>
              <span aria-hidden className="text-muted-foreground">/</span>
              {index < drillState.filters.length - 1 ? (
                <Button variant="link" size="sm" className="h-auto px-0" onClick={() => onNavigate(index + 1)}>
                  {String(filter.value)}
                </Button>
              ) : (
                <span>{String(filter.value)}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
        <Button variant="link" size="sm" className="h-auto px-0" onClick={onClear}>
          {t('clear')}
        </Button>
      </div>
    </AicserUi>
  );
}

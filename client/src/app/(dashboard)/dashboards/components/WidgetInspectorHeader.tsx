'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { AicserUi } from '@/components/aicser-ui/scope';
import type { WidgetInstance } from '../stores/dashboardStoreTypes';
import { getWidgetSetupIssues } from '../utils/widgetSetupStatus';

type Props = {
  widget: WidgetInstance | null;
  chartTypeLabel?: string;
};

export function WidgetInspectorHeader({ widget, chartTypeLabel }: Props) {
  const t = useTranslations('properties_panel');
  const td = useTranslations('dashboards_page');
  const issues = getWidgetSetupIssues(widget);

  if (!widget) return null;

  return (
    <AicserUi>
      <header className="widget-inspector-header">
        <p className="widget-inspector-header-title">
          {widget.title?.trim() || chartTypeLabel || widget.chartType}
        </p>
        {issues.length > 0 ? (
          <ul className="widget-inspector-issues">
            {issues.map((issue) => (
              <li key={issue.key}>{td(issue.messageKey as 'setup_missing_source')}</li>
            ))}
          </ul>
        ) : (
          <Badge className="bg-green-600/15 text-xs text-green-700 dark:text-green-400">
            {t('setup_complete')}
          </Badge>
        )}
      </header>
    </AicserUi>
  );
}

export default WidgetInspectorHeader;

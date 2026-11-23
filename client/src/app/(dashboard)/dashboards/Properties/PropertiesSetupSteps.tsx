'use client';

import React from 'react';
import { CircleCheck } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Steps } from '@/components/aicser-ui/steps';
import { isContentWidgetType, isControlWidgetType } from './widgetPropertyProfile';
import type { WidgetInstance } from '../stores/useDashboardStore';
import { runsOwnSql } from '../utils/chartQueryMode';

type Props = {
  widget: WidgetInstance | null;
  onFocusSection?: (section: 'dataSource' | 'table' | 'fields' | 'style') => void;
};

export function PropertiesSetupSteps({ widget, onFocusSection }: Props) {
  const t = useTranslations('dashboards');

  if (!widget || isContentWidgetType(widget.chartType)) return null;

  const isSlicer = isControlWidgetType(widget.chartType);
  const hasSource = Boolean(widget.dataSourceId || (widget.chartQuery as { dataSourceId?: string })?.dataSourceId);
  const hasSqlDataset = runsOwnSql(widget);
  const hasTable = Boolean(widget.chartQuery?.tableName) || hasSqlDataset;
  const hasFields = Boolean(
    (widget.chartQuery as { field?: string })?.field ||
      widget.chartQuery?.x ||
      widget.chartQuery?.yMetrics?.length ||
      widget.chartQuery?.aggregate ||
      hasSqlDataset
  );
  const hasStyle = Boolean(widget.chartOptions && Object.keys(widget.chartOptions).length > 0);

  const current = isSlicer
    ? !hasSource
      ? 0
      : !hasFields
        ? 1
        : 2
    : !hasSource
      ? 0
      : !hasTable
        ? 1
        : !hasFields
          ? 2
          : hasStyle
            ? 4
            : 3;

  const titles = isSlicer
    ? [t('setup_step_source'), t('slicer_filter_field')]
    : [t('setup_step_source'), t('setup_step_table'), t('setup_step_fields'), t('setup_step_style')];

  const focus = (idx: number) => {
    if (!onFocusSection) return;
    if (isSlicer) {
      onFocusSection(idx === 0 ? 'dataSource' : 'fields');
      return;
    }
    const sections: Array<'dataSource' | 'table' | 'fields' | 'style'> = ['dataSource', 'table', 'fields', 'style'];
    onFocusSection(sections[idx]);
  };

  return (
    <AicserUi>
      <div className="mb-3">
        <p className="mb-1.5 flex items-center gap-1 text-xs text-muted-foreground">
          <CircleCheck className="size-3.5" />
          {t('setup_progress_hint')}
        </p>
        <Steps
          current={current}
          items={titles.map((title) => ({ title }))}
          onChange={onFocusSection ? focus : undefined}
        />
      </div>
    </AicserUi>
  );
}

export default PropertiesSetupSteps;

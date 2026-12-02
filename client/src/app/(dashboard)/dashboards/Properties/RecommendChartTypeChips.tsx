'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { AicserUi } from '@/components/aicser-ui/scope';
import { recommendChartTypes, type ColumnHint } from '../utils/chartRecommendations';
import type { WidgetType } from '../stores/useDashboardStore';

type Props = {
  chartType: WidgetType;
  xField?: string;
  yFields?: string[];
  columns?: ColumnHint[];
  onSelect: (type: WidgetType) => void;
};

export function RecommendChartTypeChips({ chartType, xField, yFields = [], columns = [], onSelect }: Props) {
  const t = useTranslations('dashboards');
  const recs = recommendChartTypes(xField, yFields, columns).filter((r) => r !== chartType);

  if (recs.length === 0) return null;

  return (
    <AicserUi>
      <div className="mb-2 flex flex-wrap items-center gap-1">
        <span className="mr-2 text-xs text-muted-foreground">{t('recommend_chart_type')}</span>
        {recs.slice(0, 4).map((type) => (
          <button key={type} type="button" className="border-0 bg-transparent p-0" onClick={() => onSelect(type as WidgetType)}>
            <Badge variant="secondary" className="cursor-pointer">
              {t(`chart_type_${type}` as 'chart_type_bar')}
            </Badge>
          </button>
        ))}
      </div>
    </AicserUi>
  );
}

export default RecommendChartTypeChips;

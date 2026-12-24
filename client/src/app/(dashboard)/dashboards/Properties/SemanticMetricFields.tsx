'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { fetchApi } from '@/utils/api';
import { useSubscriptionStore } from '@/stores/useSubscriptionStore';
import { useUiText } from '@/lib/i18n/uiText';

type Metric = { id: string; name: string; expression?: string; description?: string; certified?: boolean };
type Dimension = { id: string; name: string; expression?: string };

type Props = {
  dataSourceId?: string;
  chartQuery?: Record<string, unknown>;
  onChange: (updates: Record<string, unknown>) => void;
  recommendWhenAvailable?: boolean;
};

export function SemanticMetricFields({
  dataSourceId,
  chartQuery,
  onChange,
  recommendWhenAvailable = false,
}: Props) {
  const uiText = useUiText();
  const t = useTranslations('dashboards');
  const [useSemantic, setUseSemantic] = useState(Boolean(chartQuery?.semantic_metric_id));
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [dimensions, setDimensionList] = useState<Dimension[]>([]);
  const [loading, setLoading] = useState(false);
  const {
    features,
    loading: planFeaturesLoading,
  } = useSubscriptionStore();
  const hasPlatformServices = features.platform_services === true;

  useEffect(() => {
    if (!dataSourceId) return;
    if (planFeaturesLoading) return;
    if (!hasPlatformServices) {
      setMetrics([]);
      setDimensionList([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    Promise.all([
      fetchApi(`semantic/metrics?data_source_id=${encodeURIComponent(dataSourceId)}`),
      fetchApi(`semantic/dimensions?data_source_id=${encodeURIComponent(dataSourceId)}`),
    ])
      .then(([mRes, dRes]) => {
        const m = mRes?.metrics || [];
        const d = dRes?.dimensions || [];
        setMetrics(m);
        setDimensionList(d);
        if (recommendWhenAvailable && m.length > 0 && !chartQuery?.semantic_metric_id) {
          const certified = m.filter((x: Metric) => x.certified);
          const pick = (certified.length ? certified : m)[0];
          setUseSemantic(true);
          onChange({
            semantic_metric_id: pick.id,
            semantic_dimension_ids: [],
            data_source_id: dataSourceId,
          });
        }
      })
      .catch(() => {
        setMetrics([]);
        setDimensionList([]);
      })
      .finally(() => setLoading(false));
  }, [
    dataSourceId,
    recommendWhenAvailable,
    chartQuery?.semantic_metric_id,
    planFeaturesLoading,
    hasPlatformServices,
    onChange,
  ]);

  const metricId = chartQuery?.semantic_metric_id as string | undefined;
  const dimensionIds = (chartQuery?.semantic_dimension_ids as string[]) || [];

  const setDimensions = (ids: string[]) => {
    const selected = dimensions.filter((d) => ids.includes(d.id));
    const drillPath = selected.map((d) => d.expression || d.name).filter(Boolean);
    onChange({
      semantic_dimension_ids: ids,
      x: selected[0]?.expression || chartQuery?.x,
      drillPath: drillPath.length ? drillPath : chartQuery?.drillPath,
    });
  };

  return (
    <AicserUi>
      <div className="flex w-full flex-col gap-2">
        <label className="flex items-center gap-2 text-sm">
          <Switch
            checked={useSemantic}
            onCheckedChange={(checked) => {
              setUseSemantic(checked);
              if (!checked) {
                onChange({
                  semantic_metric_id: undefined,
                  semantic_dimension_ids: [],
                });
              }
            }}
          />
          {t('semantic_mode_label')}
        </label>
        {useSemantic && (
          <>
            <div className="flex items-center gap-2">
              <div className="min-w-0 flex-1">
                <Combobox
                  value={metricId ?? ''}
                  placeholder={t('semantic_metric_placeholder')}
                  searchPlaceholder={t('semantic_metric_placeholder')}
                  disabled={loading}
                  options={metrics.map((m) => ({ value: m.id, label: m.name, description: m.certified ? 'Certified' : undefined }))}
                  onChange={(id) => {
                    const metric = metrics.find((m) => m.id === id);
                    onChange({
                      semantic_metric_id: id,
                      yMetrics: metric?.expression
                        ? [{ field: metric.expression, aggregation: 'none', label: metric.name }]
                        : chartQuery?.yMetrics,
                      aggregate: true,
                    });
                  }}
                />
              </div>
              {loading ? <Spinner /> : null}
            </div>
            <div className="flex min-h-8 flex-wrap items-center gap-1 rounded-lg border border-input px-1.5 py-1">
              {dimensionIds.map((id) => (
                <Badge key={id} variant="secondary" className="gap-0.5">
                  {dimensions.find((d) => d.id === id)?.name ?? id}
                  <button type="button" aria-label={id} onClick={() => setDimensions(dimensionIds.filter((x) => x !== id))}>
                    <X className="size-3" />
                  </button>
                </Badge>
              ))}
              <div className="min-w-[8rem] flex-1">
                <Combobox
                  size="sm"
                  className="border-0"
                  value=""
                  disabled={loading}
                  placeholder={t('semantic_dimension_placeholder')}
                  searchPlaceholder={t('semantic_dimension_placeholder')}
                  options={dimensions.filter((d) => !dimensionIds.includes(d.id)).map((d) => ({ value: d.id, label: d.name }))}
                  onChange={(id) => setDimensions([...dimensionIds, id])}
                />
              </div>
              {dimensionIds.length ? (
                <Button type="button" variant="ghost" size="icon-xs" aria-label={uiText("Clear")} onClick={() => setDimensions([])}>
                  <X />
                </Button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </AicserUi>
  );
}

export default SemanticMetricFields;

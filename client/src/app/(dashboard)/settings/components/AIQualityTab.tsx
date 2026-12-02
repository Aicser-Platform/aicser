'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { EChartsOption } from 'echarts';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Empty } from '@/components/aicser-ui/empty';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Stat } from '@/components/aicser-ui/description-list';
import { InfoHint } from '@/components/ui/InfoHint';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Permission } from '@/hooks/usePermissions';
import { fetchApi } from '@/utils/api';
import { MiniEChart } from '@/app/(dashboard)/feed/components/MiniEChart';
import type { TabComponentProps } from '../page';
import { AIAuditLogTab } from './AIAuditLogTab';

// response_finalizer_node's grounding evaluation and the agent kernel's
// goal-verification pass/fail are already computed on every analytics turn
// (see server/ee/modules/ai/services/quality_metrics_service.py) — this tab
// is the read side of that, org-admin-only (audit:view, same tier as the
// Audit Log tab it sits next to).

interface QualitySummary {
  total_turns: number;
  avg_grounding_score: number | null;
  goal_verification_pass_rate: number | null;
  thumbs_up_rate: number | null;
  error_rate: number;
  avg_latency_ms: number | null;
  p95_latency_ms: number | null;
  window_days: number;
}

interface QualityPoint {
  date: string;
  total_turns: number;
  avg_grounding_score: number | null;
  goal_verification_pass_rate: number | null;
  thumbs_up_rate: number | null;
  error_rate: number;
}

const DAY_OPTIONS = [7, 30, 90];

const pct = (v: number | null): string => (v == null ? '—' : `${Math.round(v * 100)}%`);

const seconds = (ms: number) => Math.round(ms / 100) / 10;

/** Statistic title + an info tooltip explaining what the metric actually measures. */
const TitleWithHint: React.FC<{ label: string; hint: string }> = ({ label, hint }) => (
  <span className="inline-flex items-center">
    {label}
    <InfoHint text={hint} />
  </span>
);

export const AIQualityTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings.ai_quality');
  const { currentOrganization } = useOrganizationStore();
  const [days, setDays] = useState(30);
  const [reloads, setReloads] = useState(0);
  const [summary, setSummary] = useState<QualitySummary | null>(null);
  const [points, setPoints] = useState<QualityPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!currentOrganization?.id) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ organization_id: String(currentOrganization.id), days: String(days) });
      const [summaryRes, seriesRes] = await Promise.all([
        fetchApi(`ai/quality-metrics/summary?${params.toString()}`),
        fetchApi(`ai/quality-metrics/timeseries?${params.toString()}`),
      ]);
      setSummary(summaryRes);
      setPoints(seriesRes?.points || []);
    } catch (err) {
      console.error('[AIQualityTab]', err);
      setError(t('load_error'));
      setSummary(null);
      setPoints([]);
    } finally {
      setLoading(false);
    }
  }, [currentOrganization?.id, days, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    onSetAction?.(
      <AicserUi>
        <Button variant="outline" disabled={loading} onClick={() => { setReloads((n) => n + 1); void load(); }}>
          {loading ? <Spinner /> : <RefreshCw />}
          {t('refresh')}
        </Button>
      </AicserUi>
    );
  }, [loading, onSetAction, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const trendOption: EChartsOption = useMemo(() => {
    const dates = points.map((p) => p.date);
    return {
      grid: { left: 44, right: 16, top: 32, bottom: 28 },
      legend: { top: 0, textStyle: { fontSize: 11 } },
      tooltip: { trigger: 'axis', valueFormatter: (v) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : String(v)) },
      xAxis: { type: 'category', data: dates, axisLabel: { fontSize: 10 } },
      yAxis: { type: 'value', min: 0, max: 1, axisLabel: { formatter: (v: number) => `${Math.round(v * 100)}%`, fontSize: 10 } },
      series: [
        {
          name: t('chart_grounding'),
          type: 'line',
          smooth: true,
          data: points.map((p) => p.avg_grounding_score),
          connectNulls: true,
        },
        {
          name: t('chart_thumbs_up'),
          type: 'line',
          smooth: true,
          data: points.map((p) => p.thumbs_up_rate),
          connectNulls: true,
        },
      ],
    };
  }, [points, t]);

  return (
    <AicserUi>
      <PermissionGuard permission={Permission.AUDIT_VIEW} fallback={<Alert variant="warning" title={t('no_permission')} />}>
        <Card>
          <CardContent className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="m-0 text-sm text-muted-foreground">{t('subtitle')}</p>
              <NativeSelect
                aria-label={t('window_label')}
                className="w-40"
                value={String(days)}
                onChange={(e) => setDays(Number(e.target.value))}
              >
                {DAY_OPTIONS.map((d) => (
                  <NativeSelectOption key={d} value={String(d)}>{t('window_days', { days: d })}</NativeSelectOption>
                ))}
              </NativeSelect>
            </div>

            {error ? <Alert variant="destructive" title={error} /> : null}

            {loading ? (
              <div className="flex justify-center py-10"><Spinner className="size-6" /></div>
            ) : !summary || summary.total_turns === 0 ? (
              <Empty description={t('empty')} />
            ) : (
              <>
                <div className="flex flex-wrap gap-6">
                  <Stat label={<TitleWithHint label={t('kpi_turns')} hint={t('kpi_turns_hint')} />} value={summary.total_turns} />
                  {summary.avg_grounding_score != null ? (
                    <Stat
                      label={<TitleWithHint label={t('kpi_grounding')} hint={t('kpi_grounding_hint')} />}
                      value={<span className={summary.avg_grounding_score < 0.6 ? 'text-amber-600' : undefined}>{pct(summary.avg_grounding_score)}</span>}
                    />
                  ) : null}
                  {summary.thumbs_up_rate != null ? (
                    <Stat label={<TitleWithHint label={t('kpi_thumbs_up')} hint={t('kpi_thumbs_up_hint')} />} value={pct(summary.thumbs_up_rate)} />
                  ) : null}
                  <Stat
                    label={<TitleWithHint label={t('kpi_error_rate')} hint={t('kpi_error_rate_hint')} />}
                    value={<span className={summary.error_rate > 0.05 ? 'text-destructive' : undefined}>{pct(summary.error_rate)}</span>}
                  />
                  {summary.avg_latency_ms != null ? (
                    <Stat
                      label={<TitleWithHint label={t('kpi_latency')} hint={t('kpi_latency_slowest', { seconds: seconds(summary.p95_latency_ms ?? summary.avg_latency_ms) })} />}
                      value={`${seconds(summary.avg_latency_ms)}s`}
                    />
                  ) : null}
                </div>

                {points.length > 1 ? (
                  <Card>
                    <CardContent className="flex flex-col gap-3">
                      <h3 className="m-0 text-sm font-medium">{t('chart_title')}</h3>
                      <MiniEChart option={trendOption} height={280} />
                    </CardContent>
                  </Card>
                ) : null}
              </>
            )}
          </CardContent>
        </Card>
        <div className="mt-6">
          <AIAuditLogTab key={reloads} days={days} />
        </div>
      </PermissionGuard>
    </AicserUi>
  );
};

export default AIQualityTab;

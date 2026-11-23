'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Empty } from '@/components/aicser-ui/empty';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { InfoHint } from '@/components/ui/InfoHint';
import { fetchApi } from '@/utils/api';
import type { TabComponentProps } from '../page';

// Read side of the EE decision layer (server/ee/modules/ai/decisions): which typed
// decisions run on Jev/Laya, in which mode, and — from shadow traffic — whether each
// one is good enough to switch to primary.

interface QuestionSetStatus {
  name: string;
  version: number;
  mode: 'off' | 'shadow' | 'primary';
  thresholds: Record<string, number>;
}

interface LayerStatus {
  backend: 'off' | 'jev' | 'laya' | string;
  model: string | null;
  allowed_for_org?: boolean;
  question_sets: QuestionSetStatus[];
  ready_bar: { min_samples: number; min_agreement: number; max_p95_ms: number };
}

export interface DecisionStat {
  question_set: string;
  question_key: string;
  samples: number;
  confident_rate: number;
  agreement_when_confident: number | null;
  p95_ms: number | null;
  cost: number;
  error_rate: number;
  calibration_ece?: number | null;
  calibration_status?: 'ok' | 'drift' | 'insufficient' | null;
  ready_for_primary: boolean;
}

const DAY_OPTIONS = [7, 30, 90];
const pct = (v: number | null | undefined): string => (v == null ? '—' : `${Math.round(v * 100)}%`);

const KNOWN_SETS = new Set([
  'front_door',
  'column_role',
  'decision_frame',
  'decision_review',
  'result_fit',
  'journey_phase',
  'chart_type',
  'decision_engines',
]);

const Hint: React.FC<{ label: string; hint: string }> = ({ label, hint }) => (
  <span className="inline-flex items-center">
    {label}
    <InfoHint text={hint} />
  </span>
);

function modeBadge(mode: string): { variant: 'outline' | 'secondary'; className?: string } {
  if (mode === 'primary') return { variant: 'secondary', className: 'bg-green-600/15 text-green-700 dark:text-green-400' };
  if (mode === 'shadow') return { variant: 'secondary', className: 'bg-sky-500/10 text-sky-700 dark:text-sky-400' };
  return { variant: 'outline' };
}

export const AIDecisionLayerTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings.decision_layer');
  const [days, setDays] = useState(7);
  const [status, setStatus] = useState<LayerStatus | null>(null);
  const [stats, setStats] = useState<DecisionStat[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [st, sx] = await Promise.all([
        fetchApi<LayerStatus>('api/ai/decisions/status'),
        fetchApi<{ decisions: DecisionStat[] }>(`api/ai/decisions/stats?days=${days}`),
      ]);
      setStatus(st);
      setStats(sx?.decisions || []);
    } catch (err) {
      console.error('[AIDecisionLayerTab]', err);
      setError(t('load_error'));
    } finally {
      setLoading(false);
    }
  }, [days, t]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    onSetAction?.(
      <AicserUi>
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="inline-flex">
              <Button variant="outline" size="icon" aria-label={t('refresh')} disabled={loading} onClick={() => void load()}>
                {loading ? <Spinner /> : <RefreshCw />}
              </Button>
            </span>
          </TooltipTrigger>
          <TooltipContent>{t('refresh')}</TooltipContent>
        </Tooltip>
      </AicserUi>
    );
  }, [loading, onSetAction, load]); // eslint-disable-line react-hooks/exhaustive-deps

  const modeBySet = useMemo(() => {
    const m: Record<string, string> = {};
    (status?.question_sets || []).forEach((qs) => {
      m[qs.name] = qs.mode;
    });
    return m;
  }, [status]);

  const backend = status?.backend || 'off';

  // Every configured decision shows, even before it has traffic — otherwise an admin can't see
  // what is running in shadow until it happens to be exercised.
  const rows = useMemo<DecisionStat[]>(() => {
    const seen = new Set(stats.map((s) => s.question_set));
    const idle = (status?.question_sets || [])
      .filter((qs) => !seen.has(qs.name))
      .map((qs) => ({
        question_set: qs.name,
        question_key: '',
        samples: 0,
        confident_rate: 0,
        agreement_when_confident: null,
        p95_ms: null,
        cost: 0,
        error_rate: 0,
        ready_for_primary: false,
      }));
    return [...stats, ...idle];
  }, [stats, status]);

  return (
    <AicserUi>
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

          {status ? (
            <Alert
              variant={backend === 'off' ? 'info' : 'success'}
              title={
                backend === 'off'
                  ? t('backend_off')
                  : t('backend_on', { backend: backend === 'jev' ? 'Jev' : 'Laya', model: status.model || '' })
              }
            >
              {backend === 'off'
                ? t('enable_help')
                : t('ready_bar', {
                  samples: status.ready_bar.min_samples,
                  agreement: Math.round(status.ready_bar.min_agreement * 100),
                  p95: status.ready_bar.max_p95_ms,
                })}
            </Alert>
          ) : null}

          {status && status.allowed_for_org === false ? (
            <Alert variant="warning" title={t('blocked_by_residency')}>
              <a href="/settings?tab=ai-residency" className="underline">{t('open_residency')}</a>
            </Alert>
          ) : null}

          {loading ? (
            <div className="flex justify-center py-10"><Spinner className="size-6" /></div>
          ) : rows.length === 0 ? (
            <Empty description={t('empty')} />
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="sticky left-0 z-10 bg-card">{t('col_decision')}</TableHead>
                  <TableHead>{t('col_mode')}</TableHead>
                  <TableHead className="text-right">{t('col_samples')}</TableHead>
                  <TableHead className="text-right"><Hint label={t('col_confident')} hint={t('col_confident_hint')} /></TableHead>
                  <TableHead className="text-right"><Hint label={t('col_agreement')} hint={t('col_agreement_hint')} /></TableHead>
                  <TableHead className="text-right">{t('col_p95')}</TableHead>
                  <TableHead className="text-right"><Hint label={t('col_calibration')} hint={t('col_calibration_hint')} /></TableHead>
                  <TableHead className="text-right">{t('col_cost')}</TableHead>
                  <TableHead><Hint label={t('col_ready')} hint={t('col_ready_hint')} /></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => {
                  const name = KNOWN_SETS.has(r.question_set) ? t(`set_${r.question_set}` as never) : r.question_set;
                  const mode = modeBySet[r.question_set] || 'off';
                  const modeLook = modeBadge(mode);
                  const calibration = !r.calibration_status
                    ? null
                    : r.calibration_status === 'ok'
                      ? { variant: 'secondary' as const, className: 'bg-green-600/15 text-green-700 dark:text-green-400' }
                      : r.calibration_status === 'drift'
                        ? { variant: 'destructive' as const, className: undefined }
                        : { variant: 'outline' as const, className: undefined };
                  const ece = r.calibration_ece == null ? '' : ` · ${r.calibration_ece.toFixed(2)}`;
                  return (
                    <TableRow key={`${r.question_set}.${r.question_key}`}>
                      <TableCell className="sticky left-0 z-10 max-w-xs whitespace-normal bg-card">
                        <span className="block max-w-xs truncate font-medium" title={name}>{name}</span>
                        {r.question_key ? (
                          <span className="block max-w-xs truncate text-xs text-muted-foreground" title={r.question_key}>{r.question_key}</span>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        <Badge variant={modeLook.variant} className={modeLook.className}>{t(`mode_${mode}` as never)}</Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{r.samples}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(r.confident_rate)}</TableCell>
                      <TableCell className="text-right tabular-nums">{pct(r.agreement_when_confident)}</TableCell>
                      <TableCell className="text-right tabular-nums">{r.p95_ms == null ? '—' : `${r.p95_ms} ms`}</TableCell>
                      <TableCell className="text-right">
                        {calibration && r.calibration_status ? (
                          <Badge variant={calibration.variant} className={calibration.className}>
                            {t(`calibration_${r.calibration_status}`)}{ece}
                          </Badge>
                        ) : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{`$${(r.cost || 0).toFixed(4)}`}</TableCell>
                      <TableCell>
                        {r.ready_for_primary ? (
                          <Badge variant="secondary" className="bg-green-600/15 text-green-700 dark:text-green-400">{t('ready_yes')}</Badge>
                        ) : (
                          <Badge variant="outline">{t('ready_not_yet')}</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </AicserUi>
  );
};

export default AIDecisionLayerTab;

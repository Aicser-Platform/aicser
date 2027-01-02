'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Lightbulb } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { useDataSourceSchema } from '@/hooks/useDataSources';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import { compileMetric, listModelDimensions, listModelMetrics } from '@/api/semanticModel';
import { fetchApi } from '@/utils/api';
import { tableQuery } from './sheetData';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { plainError } from '@/lib/ui/plainError';

export type RangeRequest = { dataSourceId: string; sourceName: string; sql: string; name: string };

/**
 * Put data into the sheet at the selected cell: a table, a semantic metric (by dimensions and
 * period, the same definition as Ask and dashboards), your own SQL, or (with AI) a description
 * turned into SQL by the same text-to-SQL path as the SQL editor.
 */
export function DataRangeDialog({
  open, anchorLabel, dataSources, defaultSourceId, aiAvailable, initial, onCancel, onSubmit,
}: {
  open: boolean;
  anchorLabel: string;
  dataSources: Array<{ value: string; label: string }>;
  defaultSourceId?: string | null;
  aiAvailable: boolean;
  /** Editing an existing range's query. */
  initial?: RangeRequest | null;
  onCancel: () => void;
  onSubmit: (req: RangeRequest) => Promise<void>;
}) {
  const t = useTranslations('sheets');
  const [sourceId, setSourceId] = useState<string | null>(null);
  type Mode = 'table' | 'metric' | 'sql' | 'ai';
  const [mode, setMode] = useState<Mode>('table');
  const [metric, setMetric] = useState<string | null>(null);
  const [dims, setDims] = useState<string[]>([]);
  const [grain, setGrain] = useState<string | null>(null);
  const [table, setTable] = useState<string | null>(null);
  const [sql, setSql] = useState('');
  const [prompt, setPrompt] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { schema } = useDataSourceSchema(sourceId);
  const metricsQuery = useQuery({
    queryKey: ['range-metrics', sourceId],
    queryFn: () => Promise.all([listModelMetrics(sourceId!), listModelDimensions(sourceId!)]),
    enabled: open && mode === 'metric' && Boolean(sourceId),
  });
  const [modelMetrics, modelDims] = metricsQuery.data ?? [[], []];
  const hasTimeDim = modelDims.some((d) => dims.includes(d.name) && d.dimension_type === 'time');

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);
    if (initial) {
      setSourceId(initial.dataSourceId);
      setMode('sql');
      setSql(initial.sql);
      setName(initial.name);
    } else {
      setSourceId(defaultSourceId ?? dataSources[0]?.value ?? null);
      setMode('table');
      setTable(null);
      setSql('');
      setPrompt('');
      setName('');
    }
  }, [open, initial, defaultSourceId, dataSources]);

  const tables = useMemo(
    () => (schema?.tables ?? []).map((tb) => {
      const full = tb.schema ? `${tb.schema}.${tb.name}` : tb.name;
      return { value: full, label: tb.rowCount != null ? `${full} · ${tb.rowCount.toLocaleString()}` : full };
    }),
    [schema],
  );

  const writeSql = async () => {
    if (!sourceId || !prompt.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetchApi<{ success: boolean; code?: string; error?: string }>('/api/ai/query-editor/generate-code', {
        method: 'POST',
        body: JSON.stringify({ query: prompt.trim(), data_source_id: sourceId, language: 'sql' }),
      });
      if (!res.success || !res.code) throw new Error(res.error || t('ai_failed'));
      setSql(res.code.trim());
      setMode('sql');
      if (!name) setName(prompt.trim().slice(0, 80));
    } catch (err) {
      setError(plainError(err, t('ai_failed')));
    } finally {
      setBusy(false);
    }
  };

  const finalSql = mode === 'table' ? (table ? tableQuery(table) : '') : mode === 'metric' ? (metric ? 'metric' : '') : sql.trim();
  const submit = async () => {
    if (!sourceId || !finalSql) return;
    setBusy(true);
    setError(null);
    try {
      const rangeSql = mode === 'metric' && metric
        ? await compileMetric(sourceId, { metric, dimensions: dims, time_grain: hasTimeDim ? grain : null })
        : finalSql;
      await onSubmit({
        dataSourceId: sourceId,
        sourceName: dataSources.find((d) => d.value === sourceId)?.label ?? '',
        sql: rangeSql,
        name: name.trim() || (mode === 'table' && table ? table : mode === 'metric' && metric ? [metric, ...dims].join(' by ') : t('range_default_name')),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('query_failed')); // the query's own error, for the person who wrote it
      setBusy(false);
    }
  };

  const modes: Array<{ value: Mode; label: string }> = [
    { value: 'table', label: t('range_mode_table') },
    ...(isEnterpriseEdition ? [{ value: 'metric' as const, label: t('range_mode_metric') }] : []),
    { value: 'sql', label: t('range_mode_sql') },
    ...(aiAvailable ? [{ value: 'ai' as const, label: t('range_mode_ai') }] : []),
  ];

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="sm:max-w-[640px]">
        <DialogHeader>
          <DialogTitle>{initial ? t('range_edit_title') : t('range_insert_title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-muted-foreground">{t('range_at', { cell: anchorLabel })}</p>
          <label className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">{t('range_source')}</span>
            <Combobox
              className="w-full"
              value={sourceId}
              options={dataSources}
              placeholder={t('range_source_placeholder')}
              aria-label={t('range_source')}
              onChange={(v) => { setSourceId(v); setTable(null); }}
            />
          </label>
          {!initial ? (
            <Segmented label={t('range_insert_title')} value={mode} options={modes} onChange={setMode} className="w-full" />
          ) : null}
          {mode === 'table' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('range_table')}</span>
              <Combobox
                className="w-full"
                value={table}
                options={tables}
                placeholder={t('range_table_placeholder')}
                aria-label={t('range_table')}
                disabled={!sourceId}
                onChange={setTable}
              />
            </label>
          ) : mode === 'metric' ? (
            <>
              <label className="flex flex-col gap-1.5">
                <span className="text-sm font-medium">{t('range_metric')}</span>
                <div className="flex items-center gap-2">
                  <Combobox
                    className="w-full"
                    value={metric}
                    options={modelMetrics.map((m) => ({ value: m.name, label: m.certified ? `${m.name} ✓` : m.name }))}
                    placeholder={t('range_metric_placeholder')}
                    aria-label={t('range_metric')}
                    disabled={!sourceId}
                    onChange={setMetric}
                  />
                  {metricsQuery.isLoading ? <Spinner /> : null}
                </div>
                {!modelMetrics.length && !metricsQuery.isLoading ? <span className="text-xs text-muted-foreground">{t('range_metric_none')}</span> : null}
              </label>
              <div className="flex flex-wrap items-start gap-3">
                <div className="flex min-w-[280px] flex-1 flex-col gap-1.5">
                  <span className="text-sm font-medium">{t('range_metric_by')}</span>
                  <div className="flex max-h-40 flex-col gap-1 overflow-auto rounded-lg border p-2" role="group" aria-label={t('range_metric_by')}>
                    {modelDims.length ? modelDims.map((d) => (
                      <label key={d.name} className="flex items-center gap-2 text-sm">
                        <Checkbox
                          checked={dims.includes(d.name)}
                          onCheckedChange={(checked) => setDims((prev) => checked === true ? [...prev, d.name] : prev.filter((x) => x !== d.name))}
                        />
                        {d.name}
                      </label>
                    )) : <span className="text-xs text-muted-foreground">{t('range_metric_by_placeholder')}</span>}
                  </div>
                </div>
                {hasTimeDim ? (
                  <label className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium">{t('range_metric_grain')}</span>
                    <NativeSelect className="w-[170px]" aria-label={t('range_metric_grain')} value={grain ?? ''} onChange={(e) => setGrain(e.target.value || null)}>
                      <NativeSelectOption value="" />
                      {['day', 'week', 'month', 'quarter', 'year', 'fiscal_quarter', 'fiscal_year'].map((g) => (
                        <NativeSelectOption key={g} value={g}>{t(`grain_${g}`)}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </label>
                ) : null}
              </div>
            </>
          ) : mode === 'sql' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('range_sql')}</span>
              <Textarea value={sql} onChange={(e) => setSql(e.target.value)} rows={5} spellCheck={false} className="wb-sql max-h-72" placeholder="SELECT …" />
            </label>
          ) : (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('range_ai_prompt')}</span>
              <Textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={2} placeholder={t('range_ai_placeholder')} />
              <span className="text-xs text-muted-foreground">{t('range_ai_note')}</span>
            </label>
          )}
          {mode !== 'ai' ? (
            <label className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{t('range_name')}</span>
              <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={t('range_name_placeholder')} />
            </label>
          ) : null}
          <p className="m-0 text-xs text-muted-foreground">{t('range_live_note')}</p>
          {error ? <Alert variant="destructive" title={error} /> : null}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>{t('cancel')}</Button>
          {mode === 'ai' ? (
            <Button disabled={busy || !sourceId || !prompt.trim()} onClick={() => void writeSql()}>
              {busy ? <Spinner /> : <Lightbulb />}
              {t('range_ai_write')}
            </Button>
          ) : (
            <Button disabled={busy || !sourceId || !finalSql} onClick={() => void submit()}>
              {busy ? <Spinner /> : null}
              {initial ? t('range_update') : t('range_insert')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

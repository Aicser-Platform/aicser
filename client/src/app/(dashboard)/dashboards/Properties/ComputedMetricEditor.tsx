'use client';

import React, { useEffect, useState } from 'react';
import { Zap } from 'lucide-react';
import { notify } from '@/lib/ui/notify';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { RadioGroup, RadioGroupItem } from '@/components/aicser-ui/radio-group';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Separator } from '@/components/aicser-ui/separator';
import { Spinner } from '@/components/aicser-ui/spinner';
import { useLocale, useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { createCalcField } from '@/api/calcFields';
import { computedMetricToExpression } from '@/utils/computedMetricExpression';
import { isEnterpriseEdition } from '@/utils/appPaths';
import { useProjectStore } from '@/stores/useProjectStore';
import type { ComputedMetricSide, ComputedMetric, ComputedOperation, MetricValueFormat } from './PropertiesPanelConfig';
import type { MetricItem } from './FormFields';
import { plainError } from '@/lib/ui/plainError';

/**
 * Formula builder without SQL (Tableau / Power BI style): pick two numbers and how to combine
 * them — A ÷ B, change %, A − B, A + B, A × B — or describe the metric and let AI fill it in.
 * Every formula runs on the server as one safe, portable SQL expression.
 */

const AGGS: ComputedMetricSide['aggregation'][] = ['sum', 'count', 'distinct_count', 'avg', 'min', 'max'];
const FORMATS: MetricValueFormat[] = ['auto', 'percent', 'compact', 'currency', 'full'];
const OPS: ComputedOperation[] = ['ratio', 'change', 'difference', 'sum', 'product'];
const SYMBOL: Record<ComputedOperation, string> = { ratio: '÷', change: '→ %', difference: '−', sum: '+', product: '×' };
const PERCENT_OPS = new Set<ComputedOperation>(['ratio', 'change']);

interface Props {
  open: boolean;
  initial?: MetricItem;
  columnOptions: { label: React.ReactNode; value: string; type?: string }[];
  /** When set, fx formulas can be saved as data-source calculated fields or semantic metrics. */
  dataSourceId?: string;
  onSave: (metric: MetricItem) => void;
  onCancel: () => void;
}

const defaultSide = (): ComputedMetricSide => ({ field: '', aggregation: 'sum' });

function SideEditor({
  title,
  value,
  onChange,
  options,
}: {
  title: string;
  value: ComputedMetricSide;
  onChange: (v: ComputedMetricSide) => void;
  options: { label: string; value: string }[];
}) {
  const t = useTranslations('formula_editor');
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span className="text-[11px] font-semibold">{title}</span>
      <div className="flex gap-1.5">
        <div className="min-w-0 flex-1">
          <Combobox
            size="sm"
            placeholder={t('pick_field')}
            searchPlaceholder={t('pick_field')}
            value={value.field || ''}
            onChange={(v) => onChange({ ...value, field: v })}
            options={options}
          />
        </div>
        <NativeSelect
          size="sm"
          className="w-32"
          aria-label={title}
          value={value.aggregation}
          onChange={(e) => onChange({ ...value, aggregation: e.target.value as ComputedMetricSide['aggregation'] })}
        >
          {AGGS.map((a) => (
            <NativeSelectOption key={a} value={a}>{t(`agg_${a}` as never)}</NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
    </div>
  );
}

export function ComputedMetricEditor({ open, initial, columnOptions, dataSourceId, onSave, onCancel }: Props) {
  const t = useTranslations('formula_editor');
  const locale = useLocale();
  const message = notify;
  const projectId = useProjectStore((s) => s.currentProject?.id);
  const [promoting, setPromoting] = useState<'calc' | 'semantic' | null>(null);
  const existing = initial?.computed;
  const [label, setLabel] = useState('');
  const [op, setOp] = useState<ComputedOperation>('ratio');
  const [a, setA] = useState<ComputedMetricSide>(defaultSide());
  const [b, setB] = useState<ComputedMetricSide>(defaultSide());
  const [multiplier, setMultiplier] = useState<1 | 100>(1);
  const [valueFormat, setValueFormat] = useState<MetricValueFormat>('auto');
  const [describe, setDescribe] = useState('');
  const [suggesting, setSuggesting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setLabel(initial?.label ?? initial?.field ?? '');
    setOp((existing?.type as ComputedOperation) || 'ratio');
    setA(existing?.numerator ?? defaultSide());
    setB(existing?.denominator ?? defaultSide());
    setMultiplier(existing?.multiplier ?? 1);
    setValueFormat(initial?.valueFormat || existing?.format || (existing?.multiplier === 100 ? 'percent' : 'auto'));
    setDescribe('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, open]);

  const options = columnOptions.map((o) => ({ label: typeof o.label === 'string' ? o.label : String(o.value), value: String(o.value) }));
  const nameOf = (field: string) => options.find((o) => o.value === field)?.label || field;
  const isValid = !!a.field && !!b.field && !!label.trim();
  const percentable = PERCENT_OPS.has(op);

  const setOperation = (next: ComputedOperation) => {
    setOp(next);
    if (!PERCENT_OPS.has(next)) {
      setMultiplier(1);
      if (valueFormat === 'percent') setValueFormat('auto');
    } else if (next === 'change') {
      setMultiplier(100);
      if (valueFormat === 'auto') setValueFormat('percent');
    }
  };

  const suggest = async () => {
    if (!describe.trim()) return;
    setSuggesting(true);
    try {
      const f = await fetchApi<ComputedMetric & { label?: string }>('api/ai/formula/suggest', {
        method: 'POST',
        body: JSON.stringify({
          description: describe.trim(),
          columns: columnOptions.map((c) => ({ name: String(c.value), type: c.type })),
          locale,
        }),
      });
      setOp(f.type);
      setA(f.numerator);
      setB(f.denominator);
      setMultiplier(f.multiplier ?? 1);
      setValueFormat(f.format || (f.multiplier === 100 ? 'percent' : 'auto'));
      if (!label.trim() && f.label) setLabel(f.label);
      message.success(t('suggest_ok'));
    } catch (e) {
      message.error(e instanceof Error && e.message ? e.message : t('suggest_failed'));
    } finally {
      setSuggesting(false);
    }
  };

  const buildComputed = (): ComputedMetric => ({
    type: op,
    numerator: a,
    denominator: b,
    multiplier: percentable ? multiplier : 1,
    format: valueFormat,
  });

  const save = () => {
    if (!isValid) return;
    const computed = buildComputed();
    onSave({
      field: label.trim().replace(/\s+/g, '_').toLowerCase(),
      aggregation: 'ratio',
      label: label.trim(),
      computed,
      valueFormat,
    });
  };

  const fieldName = () => label.trim().replace(/\s+/g, '_').toLowerCase();

  const saveAsCalcField = async () => {
    if (!dataSourceId || !isValid) return;
    const expression = computedMetricToExpression(buildComputed());
    if (!expression) {
      message.error(t('promote_expression_failed'));
      return;
    }
    setPromoting('calc');
    try {
      await createCalcField(dataSourceId, {
        name: fieldName(),
        expression,
        description: label.trim(),
      });
      message.success(t('promote_calc_ok'));
    } catch (e) {
      message.error(plainError(e, t('promote_calc_failed')));
    } finally {
      setPromoting(null);
    }
  };

  const saveAsSemanticMetric = async () => {
    if (!dataSourceId || !isValid || !isEnterpriseEdition()) return;
    const expression = computedMetricToExpression(buildComputed());
    if (!expression) {
      message.error(t('promote_expression_failed'));
      return;
    }
    setPromoting('semantic');
    try {
      await fetchApi('semantic/metrics', {
        method: 'POST',
        body: JSON.stringify({
          name: label.trim(),
          expression,
          description: label.trim(),
          data_source_id: dataSourceId,
          project_id: projectId != null ? String(projectId) : undefined,
        }),
      });
      message.success(t('promote_semantic_ok'));
    } catch (e) {
      message.error(plainError(e, t('promote_semantic_failed')));
    } finally {
      setPromoting(null);
    }
  };

  const sideText = (s: ComputedMetricSide) => (s.field ? `${t(`agg_${s.aggregation}` as never)} ${nameOf(s.field)}` : '…');
  const preview =
    op === 'change'
      ? t('preview_change', { a: sideText(a), b: sideText(b) })
      : `${sideText(a)} ${SYMBOL[op]} ${sideText(b)}${percentable && multiplier === 100 ? ' × 100' : ''}`;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {isEnterpriseEdition() ? (
            <div>
              <span className="text-[11px] font-semibold">{t('describe')}</span>
              <div className="mt-1 flex gap-1">
                <Input
                  id="formula-describe"
                  value={describe}
                  onChange={(e) => setDescribe(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') void suggest(); }}
                  placeholder={t('describe_placeholder')}
                />
                <Button size="sm" disabled={suggesting} onClick={() => void suggest()}>
                  {suggesting ? <Spinner /> : <Zap />}
                  {t('suggest')}
                </Button>
              </div>
            </div>
          ) : null}

          <div>
            <span className="text-[11px] font-semibold">{t('name')}</span>
            <Input id="formula-name" className="mt-1" value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t('name_placeholder')} />
          </div>

          <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
            <Separator className="flex-1" />
            <span>{t('formula')}</span>
            <Separator className="flex-1" />
          </div>

          <SideEditor title={t('first_number')} value={a} onChange={setA} options={options} />
          <Segmented
            label={t('formula')}
            size="sm"
            className="w-full"
            value={op}
            onChange={(v) => setOperation(v as ComputedOperation)}
            options={OPS.map((o) => ({ value: o, label: t(`op_${o}` as never) }))}
          />
          <SideEditor title={t('second_number')} value={b} onChange={setB} options={options} />

          {percentable ? (
            <div>
              <span className="text-[11px] font-semibold">{t('result')}</span>
              <RadioGroup
                className="mt-1 flex flex-row gap-3"
                value={String(multiplier)}
                onValueChange={(v) => {
                  const m = Number(v) as 1 | 100;
                  setMultiplier(m);
                  if (m === 100 && valueFormat === 'auto') setValueFormat('percent');
                }}
              >
                <RadioGroupItem value="1">{t('result_ratio')}</RadioGroupItem>
                <RadioGroupItem value="100">{t('result_percent')}</RadioGroupItem>
              </RadioGroup>
            </div>
          ) : null}

          <div>
            <span className="text-[11px] font-semibold">{t('format')}</span>
            <NativeSelect
              size="sm"
              className="mt-1 w-full"
              aria-label={t('format')}
              value={valueFormat}
              onChange={(e) => setValueFormat(e.target.value as MetricValueFormat)}
            >
              {FORMATS.map((f) => (
                <NativeSelectOption key={f} value={f}>{t(`format_${f}` as never)}</NativeSelectOption>
              ))}
            </NativeSelect>
          </div>

          <div className="rounded-md bg-muted px-2.5 py-1.5 text-xs">
            <span className="text-muted-foreground">{t('preview')}: </span>
            <span>{preview}</span>
          </div>
        </div>
        <DialogFooter>
          {dataSourceId ? (
            <Button variant="outline" disabled={!isValid || promoting !== null} onClick={() => void saveAsCalcField()}>
              {promoting === 'calc' ? <Spinner /> : null}
              {t('promote_calc_field')}
            </Button>
          ) : null}
          {dataSourceId && isEnterpriseEdition() ? (
            <Button variant="outline" disabled={!isValid || promoting !== null} onClick={() => void saveAsSemanticMetric()}>
              {promoting === 'semantic' ? <Spinner /> : null}
              {t('promote_semantic_metric')}
            </Button>
          ) : null}
          <Button variant="outline" onClick={onCancel}>{t('cancel')}</Button>
          <Button disabled={!isValid} onClick={save}>
            {initial?.computed ? t('save') : t('add')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export default ComputedMetricEditor;

'use client';

import React, { useState } from 'react';
import { Zap } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { fetchApi } from '@/utils/api';
import { computedMetricToExpression } from '@/utils/computedMetricExpression';
import type { ComputedMetricSide, ComputedOperation } from '@/app/(dashboard)/dashboards/Properties/PropertiesPanelConfig';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Field, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Textarea } from '@/components/aicser-ui/textarea';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const AGGS: ComputedMetricSide['aggregation'][] = ['sum', 'count', 'distinct_count', 'avg', 'min', 'max'];
const OPS: ComputedOperation[] = ['ratio', 'change', 'difference', 'sum', 'product'];

type Props = {
  open: boolean;
  columnOptions: { label: string; value: string; type?: string }[];
  onCancel: () => void;
  onSave: (payload: { name: string; expression: string; description: string }) => void;
};

const defaultSide = (): ComputedMetricSide => ({ field: '', aggregation: 'sum' });

export function CalcFieldBuilderModal({ open, columnOptions, onCancel, onSave }: Props) {
  const t = useTranslations('schema_explorer');
  const tFx = useTranslations('formula_editor');
  const locale = useLocale();
  const [mode, setMode] = useState<'simple' | 'advanced'>('simple');
  const [label, setLabel] = useState('');
  const [op, setOp] = useState<ComputedOperation>('ratio');
  const [a, setA] = useState<ComputedMetricSide>(defaultSide());
  const [b, setB] = useState<ComputedMetricSide>(defaultSide());
  const [describe, setDescribe] = useState('');
  const [suggesting, setSuggesting] = useState(false);
  const [name, setName] = useState('');
  const [expression, setExpression] = useState('');
  const [description, setDescription] = useState('');
  const [errors, setErrors] = useState<{ name?: string; expression?: string }>({});

  const options = columnOptions.map((o) => ({ label: o.label, value: o.value }));
  const simpleValid = Boolean(label.trim() && a.field && b.field);

  const buildSimpleExpression = () => {
    const built = computedMetricToExpression({
      type: op,
      numerator: a,
      denominator: b,
      multiplier: op === 'change' || op === 'ratio' ? (op === 'change' ? 100 : 1) : 1,
    });
    return built;
  };

  const suggest = async () => {
    if (!describe.trim() || !columnOptions.length) return;
    setSuggesting(true);
    try {
      const f = await fetchApi<{
        type: ComputedOperation;
        numerator: ComputedMetricSide;
        denominator: ComputedMetricSide;
        label?: string;
      }>('/api/ai/formula/suggest', {
        method: 'POST',
        body: JSON.stringify({
          description: describe.trim(),
          columns: columnOptions.map((c) => ({ name: c.value, type: c.type })),
          locale,
        }),
      });
      setOp(f.type);
      setA(f.numerator);
      setB(f.denominator);
      if (!label.trim() && f.label) setLabel(f.label);
    } finally {
      setSuggesting(false);
    }
  };

  const submit = () => {
    if (mode === 'simple') {
      const built = buildSimpleExpression();
      if (!built) return;
      const simpleName = label.trim().replace(/\s+/g, '_').toLowerCase();
      if (!NAME_PATTERN.test(simpleName)) return;
      onSave({ name: simpleName, expression: built, description: label.trim() });
      return;
    }
    const next: { name?: string; expression?: string } = {};
    if (!name.trim()) next.name = t('calc_field_name_required');
    else if (!NAME_PATTERN.test(name.trim())) next.name = t('calc_field_name_pattern');
    if (!expression.trim()) next.expression = t('calc_expression_required');
    setErrors(next);
    if (next.name || next.expression) return;
    onSave({
      name: name.trim(),
      expression: expression.trim(),
      description: description.trim(),
    });
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onCancel(); }}>
      <DialogContent className="sm:max-w-[520px]">
        <AicserUi>
          <DialogHeader>
            <DialogTitle>{t('calc_modal_title')}</DialogTitle>
          </DialogHeader>
          <Alert variant="info" className="mb-3" title={t('calc_save_where_hint')} />
          <Segmented
            className="mb-3"
            label={t('calc_modal_title')}
            value={mode}
            onChange={setMode}
            options={[
              { label: t('calc_mode_simple'), value: 'simple' },
              { label: t('calc_mode_advanced'), value: 'advanced' },
            ]}
          />
          {mode === 'simple' ? (
            <div className="flex flex-col gap-2.5">
              {!columnOptions.length ? <Alert variant="warning" title={t('calc_no_columns')} /> : null}
              <Input placeholder={t('calc_field_name')} value={label} onChange={(e) => setLabel(e.target.value)} aria-label={t('calc_field_name')} />
              <NativeSelect className="w-full" value={op} aria-label={t('calc_mode_simple')} onChange={(e) => setOp(e.target.value as ComputedOperation)}>
                {OPS.map((o) => (
                  <NativeSelectOption key={o} value={o}>{tFx(`op_${o}` as never)}</NativeSelectOption>
                ))}
              </NativeSelect>
              <div className="flex gap-2">
                <Combobox className="min-w-0 flex-1" placeholder={tFx('pick_field')} value={a.field || undefined} onChange={(v) => setA({ ...a, field: v })} options={options} />
                <NativeSelect className="w-[110px]" value={a.aggregation} aria-label={tFx('pick_field')} onChange={(e) => setA({ ...a, aggregation: e.target.value as ComputedMetricSide['aggregation'] })}>
                  {AGGS.map((x) => <NativeSelectOption key={x} value={x}>{tFx(`agg_${x}` as never)}</NativeSelectOption>)}
                </NativeSelect>
              </div>
              <div className="flex gap-2">
                <Combobox className="min-w-0 flex-1" placeholder={tFx('pick_field')} value={b.field || undefined} onChange={(v) => setB({ ...b, field: v })} options={options} />
                <NativeSelect className="w-[110px]" value={b.aggregation} aria-label={tFx('pick_field')} onChange={(e) => setB({ ...b, aggregation: e.target.value as ComputedMetricSide['aggregation'] })}>
                  {AGGS.map((x) => <NativeSelectOption key={x} value={x}>{tFx(`agg_${x}` as never)}</NativeSelectOption>)}
                </NativeSelect>
              </div>
              <Textarea placeholder={t('calc_describe_placeholder')} value={describe} onChange={(e) => setDescribe(e.target.value)} rows={2} />
              <Button variant="outline" disabled={!describe.trim() || suggesting} onClick={() => void suggest()}>
                {suggesting ? <Spinner /> : <Zap />}
                {t('calc_ai_fill')}
              </Button>
              {simpleValid && buildSimpleExpression() ? (
                <code className="text-[11px] text-muted-foreground">{buildSimpleExpression()}</code>
              ) : null}
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Field data-invalid={errors.name ? true : undefined}>
                <FieldLabel>{t('calc_field_name')}</FieldLabel>
                <Input value={name} onChange={(e) => setName(e.target.value)} />
                {errors.name ? <FieldError>{errors.name}</FieldError> : null}
              </Field>
              <Field data-invalid={errors.expression ? true : undefined}>
                <FieldLabel className="inline-flex items-center gap-1">
                  {t('calc_expression')}
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span className="text-muted-foreground">ⓘ</span>
                    </TooltipTrigger>
                    <TooltipContent>{t('calc_expression_tooltip')}</TooltipContent>
                  </Tooltip>
                </FieldLabel>
                <Textarea value={expression} onChange={(e) => setExpression(e.target.value)} rows={3} placeholder="SUM(amount) / COUNT(*)" />
                {errors.expression ? <FieldError>{errors.expression}</FieldError> : null}
              </Field>
              <Field>
                <FieldLabel>{t('calc_description')}</FieldLabel>
                <Input placeholder={t('calc_description_placeholder')} value={description} onChange={(e) => setDescription(e.target.value)} />
              </Field>
            </div>
          )}
          <DialogFooter>
            <Button onClick={submit}>{t('calc_modal_save')}</Button>
          </DialogFooter>
        </AicserUi>
      </DialogContent>
    </Dialog>
  );
}

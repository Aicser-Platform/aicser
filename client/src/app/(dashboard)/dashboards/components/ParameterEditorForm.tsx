'use client';

import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Input } from '@/components/aicser-ui/input';
import { Label } from '@/components/aicser-ui/label';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Textarea } from '@/components/aicser-ui/textarea';
import type { DashboardParameter } from '@/types/dashboard';
import type { ParameterProblem } from '../utils/dashboardParameters';

type Props = {
  parameters: DashboardParameter[];
  onChange: (parameters: DashboardParameter[]) => void;
  dataSourceOptions: { value: string; label: string }[];
  /** Problems to show (after trying to save). */
  problems?: ParameterProblem[];
};

const splitList = (raw: string) =>
  raw
    .split(/[\n,]/)
    .map((v) => v.trim())
    .filter(Boolean);

function typed(param: DashboardParameter, values: string[]): Array<string | number> {
  if (param.type !== 'number') return values;
  return values.map(Number).filter((n) => Number.isFinite(n));
}

function listText(value: DashboardParameter['default'] | DashboardParameter['options']): string {
  if (value == null) return '';
  return (Array.isArray(value) ? value : [value]).join(', ');
}

function nextName(parameters: DashboardParameter[]): string {
  let n = parameters.length + 1;
  while (parameters.some((p) => p.id === `param_${n}`)) n += 1;
  return `param_${n}`;
}

/** Edits the dashboard's parameters: name, kind, choices (fixed or read from data), bounds and default. */
export function ParameterEditorForm({ parameters, onChange, dataSourceOptions, problems = [] }: Props) {
  const t = useTranslations('dashboards');

  const updateAt = (idx: number, patch: Partial<DashboardParameter>) =>
    onChange(parameters.map((p, i) => (i === idx ? { ...p, ...patch } : p)));

  const add = () =>
    onChange([...parameters, { id: nextName(parameters), label: t('parameter_new_label'), type: 'text', default: [] }]);

  return (
    <div className="flex flex-col gap-3 pt-2">
      <p className="m-0 text-xs text-muted-foreground">{t('parameter_help')}</p>
      {parameters.map((p, idx) => {
        const fromData = !!p.options_sql;
        return (
          <section key={idx} className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_140px_auto]">
              <Input
                aria-label={t('parameter_label')}
                placeholder={t('parameter_label')}
                value={p.label ?? ''}
                onChange={(e) => updateAt(idx, { label: e.target.value })}
              />
              <Input
                aria-label={t('parameter_name')}
                placeholder={t('parameter_name')}
                className="font-mono"
                value={p.id}
                onChange={(e) => updateAt(idx, { id: e.target.value.replace(/\s+/g, '_') })}
              />
              <NativeSelect
                aria-label={t('parameter_type')}
                value={p.type}
                onChange={(e) => updateAt(idx, { type: e.target.value as DashboardParameter['type'] })}
              >
                <NativeSelectOption value="text">{t('parameter_type_text')}</NativeSelectOption>
                <NativeSelectOption value="number">{t('parameter_type_number')}</NativeSelectOption>
                <NativeSelectOption value="date">{t('parameter_type_date')}</NativeSelectOption>
              </NativeSelect>
              <Button
                variant="ghost"
                size="icon-sm"
                className="icon-only-btn self-center"
                aria-label={t('parameter_remove')}
                onClick={() => onChange(parameters.filter((_, i) => i !== idx))}
              >
                <Trash2 />
              </Button>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`parameter-multi-${idx}`}
                checked={!!p.multi}
                onCheckedChange={(v) => updateAt(idx, { multi: v === true })}
              />
              <Label htmlFor={`parameter-multi-${idx}`}>{t('parameter_multi')}</Label>
            </div>
            <NativeSelect
              aria-label={t('parameter_choices')}
              value={fromData ? 'data' : p.options ? 'list' : 'any'}
              onChange={(e) => {
                const mode = e.target.value;
                if (mode === 'data')
                  updateAt(idx, {
                    options: undefined,
                    options_sql: { data_source_id: dataSourceOptions[0]?.value ?? '', sql: '' },
                  });
                else if (mode === 'list') updateAt(idx, { options: [], options_sql: undefined });
                else updateAt(idx, { options: undefined, options_sql: undefined });
              }}
            >
              <NativeSelectOption value="any">{t('parameter_choices_any')}</NativeSelectOption>
              <NativeSelectOption value="list">{t('parameter_choices_list')}</NativeSelectOption>
              <NativeSelectOption value="data">{t('parameter_choices_data')}</NativeSelectOption>
            </NativeSelect>
            {p.options && !fromData ? (
              <Textarea
                aria-label={t('parameter_choices_list')}
                placeholder={t('parameter_choices_placeholder')}
                rows={2}
                defaultValue={listText(p.options)}
                onBlur={(e) => updateAt(idx, { options: typed(p, splitList(e.target.value)) })}
              />
            ) : null}
            {fromData && p.options_sql ? (
              <div className="flex flex-col gap-2">
                <NativeSelect
                  aria-label={t('parameter_source')}
                  value={p.options_sql.data_source_id}
                  onChange={(e) =>
                    updateAt(idx, { options_sql: { ...p.options_sql!, data_source_id: e.target.value } })
                  }
                >
                  {dataSourceOptions.map((o) => (
                    <NativeSelectOption key={o.value} value={o.value}>
                      {o.label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <Textarea
                  aria-label={t('parameter_query')}
                  placeholder="SELECT DISTINCT region FROM sales ORDER BY 1"
                  className="font-mono text-xs"
                  rows={2}
                  value={p.options_sql.sql}
                  onChange={(e) => updateAt(idx, { options_sql: { ...p.options_sql!, sql: e.target.value } })}
                />
              </div>
            ) : null}
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <Input
                aria-label={t('parameter_default')}
                placeholder={t('parameter_default')}
                type={p.type === 'date' && !p.multi ? 'date' : 'text'}
                defaultValue={listText(p.default)}
                key={`${p.id}-${p.type}-${p.multi ? 1 : 0}`}
                onBlur={(e) => {
                  const values = typed(p, splitList(e.target.value));
                  updateAt(idx, { default: p.multi ? values : values.slice(0, 1) });
                }}
              />
              {p.type === 'number' ? (
                <>
                  <Input
                    type="number"
                    aria-label={t('parameter_min')}
                    placeholder={t('parameter_min')}
                    value={p.min ?? ''}
                    onChange={(e) => updateAt(idx, { min: e.target.value === '' ? undefined : Number(e.target.value) })}
                  />
                  <Input
                    type="number"
                    aria-label={t('parameter_max')}
                    placeholder={t('parameter_max')}
                    value={p.max ?? ''}
                    onChange={(e) => updateAt(idx, { max: e.target.value === '' ? undefined : Number(e.target.value) })}
                  />
                </>
              ) : null}
            </div>
            <p className="m-0 text-xs text-muted-foreground">
              {t('parameter_use_as')} <code className="font-mono">{`{{${p.id}}}`}</code> ·{' '}
              <code className="font-mono">{`{{${p.id}: column}}`}</code>
            </p>
          </section>
        );
      })}
      {parameters.length === 0 ? <p className="m-0 text-sm text-muted-foreground">{t('parameter_empty')}</p> : null}
      {problems.length ? (
        <ul className="m-0 list-none p-0 text-xs text-destructive" role="alert">
          {problems.map((p) => (
            <li key={`${p.kind}:${p.label}`}>{t(`parameter_problem_${p.kind}`, { name: p.label })}</li>
          ))}
        </ul>
      ) : null}
      <Button variant="outline" className="w-full border-dashed" onClick={add}>
        <Plus />
        {t('parameter_add')}
      </Button>
    </div>
  );
}

export default ParameterEditorForm;

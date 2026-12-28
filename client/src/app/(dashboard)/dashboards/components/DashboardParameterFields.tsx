'use client';

import React, { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Input } from '@/components/aicser-ui/input';
import type { DashboardParameter, ParameterValues } from '@/types/dashboard';
import { FilterControlShell } from './FilterControlShell';
import { FilterSelectField } from './filterFields';

type Props = {
  parameters: DashboardParameter[];
  /** Each parameter's current values (picked, else its default). */
  values: ParameterValues;
  onChange: (id: string, values: Array<string | number>) => void;
  /** Reads a parameter's choices from data (parameters with options_from_data). */
  loadOptions?: (id: string) => Promise<Array<string | number>>;
  layout?: 'panel' | 'toolbar';
};

function useChoices(param: DashboardParameter, loadOptions: Props['loadOptions']) {
  const fromData = !!param.options_from_data && !!loadOptions;
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; values: Array<string | number>; failed: boolean } | null>(null);
  const key = `${param.id}:${attempt}`;
  useEffect(() => {
    if (!fromData || !loadOptions) return;
    let cancelled = false;
    loadOptions(param.id)
      .then((values) => {
        if (!cancelled) setLoaded({ key, values, failed: false });
      })
      .catch(() => {
        if (!cancelled) setLoaded({ key, values: [], failed: true });
      });
    return () => {
      cancelled = true;
    };
  }, [fromData, loadOptions, param.id, key]);
  const retry = () => setAttempt((n) => n + 1);
  if (!fromData) {
    const values = param.options ?? [];
    return { values, loading: false, failed: false, hasChoices: values.length > 0, retry };
  }
  const current = loaded?.key === key ? loaded : null;
  return { values: current?.values ?? [], loading: !current, failed: !!current?.failed, hasChoices: true, retry };
}

/** A typed value, kept as a draft until Enter or leaving the field. */
function ParameterInput({
  param,
  label,
  initial,
  onCommit,
}: {
  param: DashboardParameter;
  label: string;
  initial: string;
  onCommit: (raw: string) => void;
}) {
  const [draft, setDraft] = useState(initial);
  return (
    <Input
      type={param.type === 'date' ? 'date' : param.type === 'number' ? 'number' : 'text'}
      min={param.type === 'number' ? param.min : undefined}
      max={param.type === 'number' ? param.max : undefined}
      className="h-7 w-full"
      aria-label={label}
      value={draft}
      onChange={(e) => {
        setDraft(e.target.value);
        if (param.type === 'date') onCommit(e.target.value);
      }}
      onBlur={() => param.type !== 'date' && onCommit(draft)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onCommit(draft);
      }}
    />
  );
}

function ParameterField({
  param,
  value,
  onChange,
  loadOptions,
}: {
  param: DashboardParameter;
  value: Array<string | number>;
  onChange: (values: Array<string | number>) => void;
  loadOptions: Props['loadOptions'];
}) {
  const t = useTranslations('dashboards');
  const label = param.label || param.id;
  const choices = useChoices(param, loadOptions);

  if (choices.hasChoices) {
    const options = choices.values.map((v) => ({ label: String(v), value: String(v) }));
    const asTyped = (picked: string) => {
      const match = choices.values.find((v) => String(v) === picked);
      return match ?? (param.type === 'number' ? Number(picked) : picked);
    };
    return (
      <FilterSelectField
        label={label}
        options={options}
        loading={choices.loading}
        failed={choices.failed}
        retryLabel={t('retry')}
        onRetry={choices.retry}
        emptyLabel={t('filter_options_empty')}
        placeholder={t('filter_select_value')}
        mode={param.multi ? 'multi' : 'single'}
        showSelectAll={param.multi}
        value={param.multi ? value.map(String) : value.length ? String(value[0]) : undefined}
        onChange={(next) => {
          const list = next == null ? [] : Array.isArray(next) ? next : [next];
          onChange(list.map(asTyped));
        }}
      />
    );
  }

  const commit = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return onChange([]);
    if (param.type === 'number') {
      const n = Number(trimmed);
      if (Number.isFinite(n)) onChange([n]);
      return;
    }
    onChange([trimmed]);
  };

  return (
    <FilterControlShell label={label}>
      <ParameterInput
        key={value.length ? String(value[0]) : ''}
        param={param}
        label={label}
        initial={value.length ? String(value[0]) : ''}
        onCommit={commit}
      />
    </FilterControlShell>
  );
}

/** The dashboard's parameters as controls, shown with its filters. */
export function DashboardParameterFields({ parameters, values, onChange, loadOptions, layout = 'panel' }: Props) {
  if (!parameters.length) return null;
  return (
    <div className={layout === 'panel' ? 'report-filter-panel' : 'report-filter-toolbar-track'}>
      {parameters.map((param, index) => (
        <React.Fragment key={param.id}>
          {layout === 'panel' && index > 0 && <hr className="report-filter-hrule" />}
          <div className={layout === 'panel' ? 'report-filter-panel-item' : 'report-filter-toolbar-item'}>
            <ParameterField
              param={param}
              value={values[param.id] ?? []}
              onChange={(next) => onChange(param.id, next)}
              loadOptions={loadOptions}
            />
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

export default DashboardParameterFields;

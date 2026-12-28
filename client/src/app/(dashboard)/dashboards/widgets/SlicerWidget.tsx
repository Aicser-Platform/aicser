'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Switch } from '@/components/aicser-ui/switch';
import { useTranslations } from 'next-intl';
import { chartService } from '../services/chartService';
import { resolveDatePresets } from '../utils/dateFilterPresets';
import { normalizeFilterOptions, type RuntimeFilter, unwrapFilterOptionsResponse } from '../utils/filterOperators';
import {
  FilterDateRangeField,
  FilterSingleDateField,
  FilterNumericRangeField,
  FilterSelectField,
} from '../components/filterFields';
import { useFilterOptionsLoader } from '../hooks/useFilterOptionsLoader';

type SlicerMode = 'single' | 'multi' | 'tile' | 'date' | 'dateRange' | 'numericRange' | 'toggle';

type Props = {
  query?: {
    field?: string;
    fields?: string[];
    dataSourceId?: string;
    x?: string;
    tableName?: string;
    mode?: SlicerMode;
    numericMin?: number;
    numericMax?: number;
    cascadeFromField?: string;
  };
  config?: { placeholder?: string; label?: string; slicerLabel?: string };
  readOnly?: boolean;
  dashboardId?: string;
  runtimeFilters?: RuntimeFilter[];
  embedToken?: string;
  onFilter?: (field: string, value: unknown) => void;
};

export function SlicerWidget({
  query = {},
  config = {},
  readOnly = false,
  dashboardId,
  runtimeFilters = [],
  embedToken,
  onFilter,
}: Props) {
  const t = useTranslations('dashboards');
  const datePresets = useMemo(() => resolveDatePresets(t), [t]);

  const field = query.field || query.x || '';
  const fields = useMemo(() => {
    const configured = Array.isArray(query.fields)
      ? query.fields.map(String).filter(Boolean)
      : [];
    const fallback = field ? [field] : [];
    return Array.from(new Set(configured.length > 0 ? configured : fallback));
  }, [query.fields, field]);
  const dataSourceId = query.dataSourceId ? String(query.dataSourceId) : '';
  const tableName = query.tableName;
  const mode: SlicerMode = query.mode || 'single';
  const cascadeFromField = query.cascadeFromField || '';
  const isMulti = mode === 'multi';
  const isTile = mode === 'tile';
  const isDate = mode === 'date';
  const isDateRange = mode === 'dateRange';
  const isNumericRange = mode === 'numericRange';
  const isToggle = mode === 'toggle';
  const isDropdown = !isTile && !isDate && !isDateRange && !isNumericRange && !isToggle;

  const [optionsByField, setOptionsByField] = useState<Record<string, Array<{ label: string; value: string }>>>({});
  const [fieldsLoading, setFieldsLoading] = useState(false);
  const [fieldsFailed, setFieldsFailed] = useState(false);
  const [fieldsAttempt, setFieldsAttempt] = useState(0);

  // One field: the same loader as the filter bar (cascade, failure and retry included).
  const fetchOptions = useCallback(
    (name: string, sourceId: string, ctx?: { tableName?: string; runtimeFilters?: RuntimeFilter[]; excludeField?: string }) =>
      dashboardId
        ? chartService.getFilterOptions(dashboardId, name, sourceId, { embedToken, ...ctx })
        : Promise.resolve([]),
    [dashboardId, embedToken],
  );
  const single = useFilterOptionsLoader(field, dataSourceId || undefined, fetchOptions, runtimeFilters, {
    tableName,
    enabled: fields.length === 1 && Boolean(dashboardId) && (isDropdown || isTile),
  });
  const options = single.options;
  const loading = fields.length > 1 ? fieldsLoading : single.loading;
  const failed = fields.length > 1 ? fieldsFailed : single.failed;
  const retry = fields.length > 1 ? () => setFieldsAttempt((n) => n + 1) : () => void single.reload();
  const [loadedBounds, setLoadedBounds] = useState<{ min: number; max: number } | null>(null);

  const cascadeKey = useMemo(() => {
    if (!cascadeFromField) return '';
    const parent = runtimeFilters.find((f) => f.field === cascadeFromField);
    return parent ? JSON.stringify({ f: parent.field, o: parent.operator, v: parent.value }) : '';
  }, [cascadeFromField, runtimeFilters]);

  const activeValue = useMemo(() => {
    const match = runtimeFilters.find((f) => f.field === field && (f.operator === '=' || f.operator === 'in'));
    if (!match) return isMulti || isTile ? [] : undefined;
    if (match.operator === 'in') {
      const v = match.value;
      return Array.isArray(v) ? v.map(String) : String(v).split(',').map((s) => s.trim()).filter(Boolean);
    }
    return isMulti || isTile ? [String(match.value)] : String(match.value);
  }, [runtimeFilters, field, isMulti, isTile]);

  const activeValueForField = (fieldName: string) => {
    const match = runtimeFilters.find((f) => f.field === fieldName && (f.operator === '=' || f.operator === 'in'));
    if (!match) return isMulti || isTile ? [] : undefined;
    if (match.operator === 'in') {
      const v = match.value;
      return Array.isArray(v) ? v.map(String) : String(v).split(',').map((s) => s.trim()).filter(Boolean);
    }
    return isMulti || isTile ? [String(match.value)] : String(match.value);
  };

  const configuredMin = query.numericMin;
  const configuredMax = query.numericMax;
  const numMin = configuredMin ?? loadedBounds?.min ?? 0;
  const numMax = configuredMax ?? loadedBounds?.max ?? 100;

  useEffect(() => {
    if (fields.length <= 1 || !dataSourceId || !dashboardId) return;
    setFieldsLoading(true);
    setFieldsFailed(false);
    let cancelled = false;
    Promise.all(
      fields.map((fieldName) =>
        chartService
          .getFilterOptions(dashboardId, fieldName, dataSourceId, {
            embedToken,
            tableName,
            runtimeFilters,
            excludeField: fieldName,
          })
          .then((vals) => [fieldName, normalizeFilterOptions(unwrapFilterOptionsResponse(vals))] as const)
          .catch(() => {
            if (!cancelled) setFieldsFailed(true);
            return [fieldName, []] as const;
          }),
      ),
    )
      .then((entries) => {
        if (cancelled) return;
        setOptionsByField(Object.fromEntries(entries));
      })
      .finally(() => {
        if (!cancelled) setFieldsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [fields, dataSourceId, dashboardId, tableName, embedToken, runtimeFilters, fieldsAttempt]);

  useEffect(() => {
    if (!isNumericRange || !field || !dataSourceId || !dashboardId) return;
    if (configuredMin != null && configuredMax != null) return;
    let cancelled = false;
    chartService
      .getFilterFieldStats(dashboardId, field, dataSourceId, {
        embedToken,
        tableName,
        runtimeFilters: runtimeFilters.filter((f) => f.field !== field),
      })
      .then((stats) => {
        if (cancelled || typeof stats.min !== 'number' || typeof stats.max !== 'number') return;
        if (stats.min === stats.max) {
          setLoadedBounds({ min: stats.min - 1, max: stats.max + 1 });
        } else {
          setLoadedBounds({ min: stats.min, max: stats.max });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isNumericRange, field, dataSourceId, dashboardId, tableName, embedToken, configuredMin, configuredMax, runtimeFilters]);

  const label = config.slicerLabel || config.label || field;

  if (!fields.length) {
    return (
      <div className="widget-center" style={{ padding: 16 }}>
        <span className="text-muted-foreground">{t('slicer_pick_field')}</span>
      </div>
    );
  }

  if (fields.length > 1) {
    const labelPrefix = config.slicerLabel || config.label || 'Filters';
    return (
      <div className="slicer-widget slicer-filter-block" style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <span className="slicer-widget-label font-semibold">
          {labelPrefix}
        </span>
        {fields.map((fieldName) => (
          <FilterSelectField
            key={fieldName}
            label={fieldName}
            mode={isMulti ? 'multi' : 'single'}
            placeholder={config.placeholder || t('slicer_select_placeholder', { field: fieldName })}
            options={optionsByField[fieldName] || []}
            loading={loading}
            disabled={readOnly}
            value={activeValueForField(fieldName) as string | string[] | undefined}
            maxTagCount={isMulti ? 2 : undefined}
            variant="slicer"
            showSelectAll={isMulti}
            selectAllLabel={t('slicer_select_all')}
            clearAllLabel={t('slicer_clear_all')}
            emptyLabel={failed ? t('filter_options_failed') : undefined}
            failed={failed}
            retryLabel={t('retry')}
            onRetry={retry}
            onChange={(v) => onFilter?.(fieldName, v ?? (isMulti ? [] : null))}
          />
        ))}
      </div>
    );
  }

  if (isTile) {
    const selected = (activeValue as string[]) || [];
    const allValues = options.map((o) => o.value);
    const allSelected = allValues.length > 0 && allValues.every((v) => selected.includes(v));
    return (
      <AicserUi>
      <div className="slicer-widget slicer-tile" style={{ padding: '8px 12px' }}>
        <span className="slicer-widget-label text-muted-foreground" style={{ display: 'block', marginBottom: 6 }}>
          {label}
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {loading ? (
            <span className="text-muted-foreground" style={{ fontSize: 12 }}>
              {t('slicer_loading')}
            </span>
          ) : failed && !options.length ? (
            <span className="text-muted-foreground" style={{ fontSize: 12 }}>
              {t('filter_options_failed')}{' '}
              <Button variant="link" size="sm" style={{ padding: 0, fontSize: 12 }} onClick={retry}>
                {t('retry')}
              </Button>
            </span>
          ) : (
            options.map((opt) => {
              const isActive = selected.includes(opt.value);
              return (
                <Button
                  key={opt.value}
                  size="sm"
                  variant={isActive ? 'default' : 'outline'}
                  disabled={readOnly}
                  onClick={() => {
                    if (!onFilter) return;
                    const next = isActive
                      ? selected.filter((v) => v !== opt.value)
                      : [...selected, opt.value];
                    onFilter(field, next.length === 0 ? null : next.length === 1 && !isMulti ? next[0] : next);
                  }}
                  className="rounded-full text-xs"
                >
                  {isActive ? <Check className="size-3.5" /> : null}
                  {opt.label}
                </Button>
              );
            })
          )}
        </div>
        <AicserUi><div className="mt-1 flex items-center gap-1">
          {!readOnly && options.length > 1 && (
            <Button
              variant="link"
              size="sm"
              style={{ padding: 0, fontSize: 11 }}
              onClick={() => {
                if (!onFilter) return;
                onFilter(field, allSelected ? null : isMulti ? allValues : allValues[0]);
              }}
            >
              {allSelected ? t('slicer_clear_all') : t('slicer_select_all')}
            </Button>
          )}
          {selected.length > 0 && (
            <Button variant="link" size="sm" style={{ padding: 0, fontSize: 11 }} onClick={() => onFilter?.(field, null)}>
              {t('clear_filters')}
            </Button>
          )}
        </div></AicserUi>
      </div>
      </AicserUi>
    );
  }

  if (isDate) {
    return (
      <div className="slicer-widget" style={{ padding: '8px 12px' }}>
        <span className="slicer-widget-label text-muted-foreground" style={{ display: 'block', marginBottom: 6 }}>
          {label}
        </span>
        <FilterSingleDateField
          label={label}
          field={field}
          runtimeFilters={runtimeFilters}
          disabled={readOnly}
          variant="slicer"
          onChange={(val) => {
            if (!onFilter) return;
            onFilter(field, val ? { __range: true, from: val, to: val } : null);
          }}
        />
      </div>
    );
  }

  if (isDateRange) {
    return (
      <div className="slicer-widget slicer-date-range" style={{ padding: '8px 12px' }}>
        <span className="slicer-widget-label text-muted-foreground" style={{ display: 'block', marginBottom: 6 }}>
          {label}
        </span>
        <FilterDateRangeField
          label={label}
          field={field}
          runtimeFilters={runtimeFilters}
          presets={datePresets}
          disabled={readOnly}
          variant="slicer"
          clearLabel={t('clear_filters')}
          onClear={() => onFilter?.(field, null)}
          onChange={(from, to) => {
            if (!onFilter) return;
            if (!from && !to) {
              onFilter(field, null);
              return;
            }
            onFilter(field, { __range: true, from: from || '', to: to || '', preset: 'custom' });
          }}
        />
      </div>
    );
  }

  if (isNumericRange) {
    return (
      <div className="slicer-widget slicer-numeric" style={{ padding: '8px 16px 4px' }}>
        <FilterNumericRangeField
          label={label}
          field={field}
          runtimeFilters={runtimeFilters}
          min={numMin}
          max={numMax}
          disabled={readOnly}
          variant="slicer"
          resetLabel={t('slicer_reset_range')}
          onChange={(range) => onFilter?.(field, { __numericRange: true, min: range[0], max: range[1] })}
        />
      </div>
    );
  }

  if (isToggle) {
    const currentMatch = runtimeFilters.find((f) => f.field === field && f.operator === '=');
    const isOn = currentMatch !== undefined && currentMatch.value !== null && currentMatch.value !== false;
    return (
      <AicserUi>
      <div className="slicer-widget" style={{ padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span className="slicer-widget-label text-muted-foreground" style={{ flex: 1 }}>
          {label}
        </span>
        <Switch
          checked={isOn}
          disabled={readOnly}
          onCheckedChange={(checked) => onFilter?.(field, checked ? true : null)}
        />
        {isOn && (
          <Button variant="link" size="sm" style={{ padding: 0, fontSize: 11 }} onClick={() => onFilter?.(field, null)}>
            {t('clear_filters')}
          </Button>
        )}
      </div>
      </AicserUi>
    );
  }

  if (isDropdown) {
    const cascadeActive = !!cascadeFromField && !!cascadeKey;
    const dropdownVal = activeValue as string | string[] | undefined;
    return (
      <div className="slicer-widget" style={{ padding: 12 }}>
        <span className="slicer-widget-label text-muted-foreground">
          {label}
        </span>
        <FilterSelectField
          label={label}
          mode={isMulti ? 'multi' : 'single'}
          placeholder={config.placeholder || t('slicer_select_placeholder', { field: label })}
          options={options}
          loading={loading}
          disabled={readOnly || !field}
          value={dropdownVal}
          maxTagCount={isMulti ? 3 : undefined}
          variant="slicer"
          showSelectAll={isMulti}
          selectAllLabel={t('slicer_select_all')}
          clearAllLabel={t('slicer_clear_all')}
          emptyLabel={failed ? t('filter_options_failed') : undefined}
          failed={failed}
          retryLabel={t('retry')}
          onRetry={retry}
          onChange={(v) => {
            if (onFilter) onFilter(field, v ?? (isMulti ? [] : null));
          }}
        />
        {cascadeActive && (
          <span className="text-muted-foreground" style={{ fontSize: 10, marginTop: 2, display: 'block' }}>
            {t('slicer_cascade_hint', { field: cascadeFromField })}
          </span>
        )}
      </div>
    );
  }

  return null;
}

export default SlicerWidget;

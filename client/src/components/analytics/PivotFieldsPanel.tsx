'use client';

import React, { useCallback, useState } from 'react';
import { GripVertical, Plus, X } from 'lucide-react';
import type { Agg } from '@/app/(dashboard)/notebooks/components/chartShape';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { distinctColumnValues } from './pivotFilters';
import {
  assignFieldToPivotZone,
  emptyPivotLayout,
  reorderInPivotZone,
  removeFieldFromPivot,
  usedInPivot,
  type PivotFieldLayout,
  type PivotZone,
  aggForValueField,
} from './pivotFieldLayout';
import './pivot-fields.css';

export type { PivotFieldLayout } from './pivotFieldLayout';
export { emptyPivotLayout };

const DND_TYPE = 'application/x-aicser-pivot-field';

export type PivotFieldsLabels = {
  fieldsTitle: string;
  fieldsHint: string;
  zoneRows: string;
  zoneColumns: string;
  zoneValues: string;
  zoneFilters: string;
  summarize: string;
  addToRow: string;
  addToColumn: string;
  addToValues: string;
  addToFilters: string;
  aggLabel: (agg: Agg) => string;
  filterAll: string;
  dragHint: string;
};

const ZONES: PivotZone[] = ['filters', 'rows', 'columns', 'values'];

function preventDefault(e: React.DragEvent) {
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
}

function readDragField(e: React.DragEvent): { field: string; fromZone: PivotZone | 'list'; fromIndex: number } | null {
  const raw = e.dataTransfer.getData(DND_TYPE);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as { field: string; fromZone: PivotZone | 'list'; fromIndex: number };
  } catch {
    return null;
  }
}

function MultiFilter({
  value,
  options,
  placeholder,
  disabled,
  onChange,
}: {
  value: string[];
  options: { value: string; label: string }[];
  placeholder: string;
  disabled?: boolean;
  onChange: (vals: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const shown = options.filter((option) => option.label.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" disabled={disabled} className="pivot-fields__filter-select w-full justify-start">
          <span className="truncate">{value.length ? value.join(', ') : placeholder}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-56">
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
        <div className="flex max-h-40 flex-col gap-1 overflow-auto">
          {shown.map((option) => {
            const checked = value.includes(option.value);
            return (
              <label key={option.value} className="flex items-center gap-2 py-1 text-sm">
                <Checkbox
                  checked={checked}
                  onCheckedChange={(next) => {
                    onChange(next === true ? [...value, option.value] : value.filter((item) => item !== option.value));
                  }}
                />
                {option.label}
              </label>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ZoneBox({
  zone,
  title,
  fields,
  layout,
  onChange,
  disabled,
  aggOptions,
  labels,
  rowData,
  columns,
}: {
  zone: PivotZone;
  title: string;
  fields: string[];
  layout: PivotFieldLayout;
  onChange: (next: PivotFieldLayout) => void;
  disabled?: boolean;
  aggOptions: Agg[];
  labels: PivotFieldsLabels;
  rowData: unknown[][];
  columns: string[];
}) {
  const [over, setOver] = useState(false);

  const onDrop = (e: React.DragEvent) => {
    preventDefault(e);
    setOver(false);
    if (disabled) return;
    const payload = readDragField(e);
    if (!payload) return;
    let next = removeFieldFromPivot(layout, payload.field);
    if (payload.fromZone !== 'list' && payload.fromZone === zone) {
      const from = payload.fromIndex;
      const to = fields.length;
      next = reorderInPivotZone(next, zone, from, to);
    } else {
      next = assignFieldToPivotZone(next, payload.field, zone);
    }
    onChange(next);
  };

  const showDefaultAgg = zone === 'values' && fields.length > 0;

  return (
    <div
      className={`pivot-fields__zone${over ? ' pivot-fields__zone--over' : ''}`}
      onDragOver={(e) => { preventDefault(e); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
    >
      <div className="pivot-fields__zone-head">
        <span className="pivot-fields__zone-title font-medium">{title}</span>
        {showDefaultAgg ? (
          <NativeSelect
            size="sm"
            value={layout.agg}
            disabled={disabled}
            aria-label={labels.summarize}
            onChange={(e) => onChange({ ...layout, agg: e.target.value as Agg })}
          >
            {aggOptions.map((a) => (
              <NativeSelectOption key={a} value={a}>{labels.aggLabel(a)}</NativeSelectOption>
            ))}
          </NativeSelect>
        ) : null}
      </div>
      <div className="pivot-fields__zone-body">
        {fields.length === 0 ? (
          <span className="pivot-fields__zone-empty text-sm text-muted-foreground">{labels.dragHint}</span>
        ) : (
          fields.map((f, index) => {
            const fieldAgg = zone === 'values' ? aggForValueField(layout, f) : layout.agg;
            const options = distinctColumnValues(columns, rowData, f);
            return (
              <div key={`${zone}-${f}`} className="pivot-fields__field-block">
                <div className="pivot-fields__tag-row">
                  <Badge
                    variant="secondary"
                    draggable={!disabled}
                    className="pivot-fields__tag pivot-fields__tag--draggable"
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DND_TYPE, JSON.stringify({ field: f, fromZone: zone, fromIndex: index }));
                      e.dataTransfer.effectAllowed = 'move';
                    }}
                  >
                    <GripVertical className="size-3" aria-hidden />
                    {f}
                    {!disabled ? (
                      <button
                        type="button"
                        className="inline-flex text-muted-foreground"
                        aria-label={f}
                        onClick={(e) => { e.preventDefault(); onChange(removeFieldFromPivot(layout, f)); }}
                      >
                        <X className="size-3" aria-hidden />
                      </button>
                    ) : null}
                  </Badge>
                  {zone === 'values' && fields.length > 1 ? (
                    <NativeSelect
                      size="sm"
                      className="pivot-fields__tag-agg"
                      value={fieldAgg}
                      disabled={disabled}
                      aria-label={labels.aggLabel(fieldAgg)}
                      onChange={(e) => onChange({
                        ...layout,
                        valueAggs: { ...layout.valueAggs, [f]: e.target.value as Agg },
                      })}
                    >
                      {aggOptions.map((a) => (
                        <NativeSelectOption key={a} value={a}>{labels.aggLabel(a)}</NativeSelectOption>
                      ))}
                    </NativeSelect>
                  ) : null}
                </div>
                {zone === 'filters' ? (
                  <MultiFilter
                    placeholder={labels.filterAll}
                    disabled={disabled}
                    value={layout.filterValues[f]?.length ? layout.filterValues[f] : []}
                    onChange={(vals) => onChange({
                      ...layout,
                      filterValues: { ...layout.filterValues, [f]: vals },
                    })}
                    options={options.map((o) => ({ value: o, label: o }))}
                  />
                ) : null}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

/** Excel-style PivotTable Fields with drag-and-drop between zones. */
export function PivotFieldsPanel({
  columns,
  rows,
  layout,
  onChange,
  labels,
  disabled,
  compact,
}: {
  columns: string[];
  rows: unknown[][];
  layout: PivotFieldLayout;
  onChange: (next: PivotFieldLayout) => void;
  labels: PivotFieldsLabels;
  disabled?: boolean;
  compact?: boolean;
}) {
  const aggOptions = (['sum', 'avg', 'count', 'min', 'max'] as Agg[]);

  const add = useCallback((field: string, zone: PivotZone) => {
    if (disabled) return;
    onChange(assignFieldToPivotZone(layout, field, zone));
  }, [disabled, layout, onChange]);

  const zoneTitle = (z: PivotZone) => {
    if (z === 'rows') return labels.zoneRows;
    if (z === 'columns') return labels.zoneColumns;
    if (z === 'values') return labels.zoneValues;
    return labels.zoneFilters;
  };

  const zoneFields = (z: PivotZone) => {
    if (z === 'rows') return layout.rows;
    if (z === 'columns') return layout.columns;
    if (z === 'values') return layout.values;
    return layout.filters;
  };

  return (
    <AicserUi>
      <div className={`pivot-fields${compact ? ' pivot-fields--compact' : ''}`}>
        <div className="pivot-fields__list">
          <span className="font-medium">{labels.fieldsTitle}</span>
          <span className="pivot-fields__hint text-sm text-muted-foreground">{labels.fieldsHint}</span>
          <ul className="pivot-fields__items">
            {columns.map((name) => {
              const zone = usedInPivot(layout, name);
              return (
                <li
                  key={name}
                  draggable={!disabled && !zone}
                  className={`pivot-fields__item${zone ? ' pivot-fields__item--used' : ''}`}
                  onDragStart={(e) => {
                    if (zone) { e.preventDefault(); return; }
                    e.dataTransfer.setData(DND_TYPE, JSON.stringify({ field: name, fromZone: 'list', fromIndex: -1 }));
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                >
                  <span className="pivot-fields__item-name">{name}</span>
                  {!disabled ? (
                    <span className="pivot-fields__item-actions">
                      <Button variant="ghost" size="xs" disabled={zone === 'filters'} onClick={() => add(name, 'filters')} aria-label={`${labels.addToFilters}: ${name}`}>
                        <Plus />F
                      </Button>
                      <Button variant="ghost" size="xs" disabled={zone === 'rows'} onClick={() => add(name, 'rows')} aria-label={`${labels.addToRow}: ${name}`}>
                        <Plus />R
                      </Button>
                      <Button variant="ghost" size="xs" disabled={zone === 'columns'} onClick={() => add(name, 'columns')} aria-label={`${labels.addToColumn}: ${name}`}>
                        <Plus />C
                      </Button>
                      <Button variant="ghost" size="xs" disabled={zone === 'values'} onClick={() => add(name, 'values')} aria-label={`${labels.addToValues}: ${name}`}>
                        <Plus />Σ
                      </Button>
                    </span>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
        <div className="pivot-fields__areas">
          {ZONES.map((z) => (
            <ZoneBox
              key={z}
              zone={z}
              title={zoneTitle(z)}
              fields={zoneFields(z)}
              layout={layout}
              onChange={onChange}
              disabled={disabled}
              aggOptions={aggOptions}
              labels={labels}
              rowData={rows}
              columns={columns}
            />
          ))}
        </div>
      </div>
    </AicserUi>
  );
}

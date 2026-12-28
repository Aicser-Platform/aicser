'use client';

import { isIdentifierColumn } from '@/utils/identifierColumn';
import React, { useState, useEffect } from 'react';
import { Check, ChevronDown, GripVertical, Info, Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button, buttonVariants } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Textarea } from '@/components/aicser-ui/textarea';
import { NumberInput } from '@/components/aicser-ui/number-input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Badge } from '@/components/aicser-ui/badge';
import { Spinner } from '@/components/aicser-ui/spinner';
import { RadioGroup, RadioGroupItem } from '@/components/aicser-ui/radio-group';
import {
  columnKind,
  operatorForColumn,
  operatorLabelKey,
  operatorsFor,
  valueInputFor,
  type ColumnKind,
} from '../utils/filterEditor';
import { METRIC_OPTIONS } from './PropertiesPanelConfig';
import type { SegmentedOption, ComputedMetric, MetricValueFormat } from './PropertiesPanelConfig';
import { ComputedMetricEditor } from './ComputedMetricEditor';
import {
  getDashboardFieldDragData,
  isDashboardFieldDrag,
  type DashboardFieldDragPayload,
} from '../utils/dashboardFieldDrag';

/* =========================================================
 * COLOR UTILITIES (For Theme Generation)
 * =======================================================*/

const hexToHsl = (hex: string) => {
  let r = 0, g = 0, b = 0;
  let a = 1;
  const hStr = hex.startsWith('#') ? hex.slice(1) : hex;
  if (hStr.length === 3) {
    r = parseInt(hStr[0] + hStr[0], 16);
    g = parseInt(hStr[1] + hStr[1], 16);
    b = parseInt(hStr[2] + hStr[2], 16);
  } else if (hStr.length === 4) {
    r = parseInt(hStr[0] + hStr[0], 16);
    g = parseInt(hStr[1] + hStr[1], 16);
    b = parseInt(hStr[2] + hStr[2], 16);
    a = parseInt(hStr[3] + hStr[3], 16) / 255;
  } else if (hStr.length === 6) {
    r = parseInt(hStr.slice(0, 2), 16);
    g = parseInt(hStr.slice(2, 4), 16);
    b = parseInt(hStr.slice(4, 6), 16);
  } else if (hStr.length === 8) {
    r = parseInt(hStr.slice(0, 2), 16);
    g = parseInt(hStr.slice(2, 4), 16);
    b = parseInt(hStr.slice(4, 6), 16);
    a = parseInt(hStr.slice(6, 8), 16) / 255;
  }
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max === min) {
    h = s = 0;
  } else {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case r: h = (g - b) / d + (g < b ? 6 : 0); break;
      case g: h = (b - r) / d + 2; break;
      case b: h = (r - g) / d + 4; break;
    }
    h /= 6;
  }
  return { h: h * 360, s: s * 100, l: l * 100, a };
};

const hslToHex = (h: number, s: number, l: number, a: number = 1) => {
  h /= 360; s /= 100; l /= 100;
  let r, g, b;
  if (s === 0) {
    r = g = b = l;
  } else {
    const hue2rgb = (p: number, q: number, t: number) => {
      if (t < 0) t += 1;
      if (t > 1) t -= 1;
      if (t < 1/6) return p + (q - p) * 6 * t;
      if (t < 1/2) return q;
      if (t < 2/3) return p + (q - p) * (2/3 - t) * 6;
      return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue2rgb(p, q, h + 1/3);
    g = hue2rgb(p, q, h);
    b = hue2rgb(p, q, h - 1/3);
  }
  const toHex = (x: number) => {
    const hexVal = Math.round(x * 255).toString(16).padStart(2, '0');
    return hexVal;
  };
  const alphaHex = a < 1 ? toHex(a) : '';
  return `#${toHex(r)}${toHex(g)}${toHex(b)}${alphaHex}`;
};

const generateShades = (hex: string) => {
  const { h, s, l, a } = hexToHsl(hex);
  // [Lighter -> Base -> Darker]
  const variations = [25, 12, 0, -12, -25];
  return variations.map(v => hslToHex(h, s, Math.min(95, Math.max(5, l + v)), a));
};

function nodeText(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join('');
  if (React.isValidElement(node)) return nodeText((node.props as { children?: React.ReactNode }).children);
  return '';
}

function pickerHex(value?: string | null): string {
  const trimmed = String(value ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}

type ShelfOption = { label: React.ReactNode; value: unknown; type?: string; description?: string };

function columnKindLabel(type?: string): string {
  const upper = String(type || '').toUpperCase();
  if (!upper) return '';
  if (upper.includes('DATE') || upper.includes('TIME')) return 'Date';
  if (upper.includes('BOOL')) return 'Boolean';
  if (/(INT|SERIAL|DECIMAL|NUMERIC|FLOAT|DOUBLE|REAL|NUMBER)/.test(upper)) return 'Number';
  return 'Text';
}

/** Searchable / multi / tags select. Values stay the option's original value (or a typed tag string). */
export function ShelfSelect({
  value,
  onChange,
  options,
  placeholder,
  disabled,
  loading,
  showSearch = false,
  allowClear,
  mode,
  className,
}: {
  value: unknown;
  onChange: (value: unknown) => void;
  options: ShelfOption[];
  placeholder?: string;
  disabled?: boolean;
  loading?: boolean;
  showSearch?: boolean;
  allowClear?: boolean;
  mode?: 'multiple' | 'tags';
  className?: string;
}) {
  const uiText = useUiText();
  const combo = options.map((o) => ({
    value: String(o.value),
    label: nodeText(o.label) || String(o.value),
    description: o.description || columnKindLabel(o.type) || undefined,
  }));
  const original = (raw: string) => options.find((o) => String(o.value) === raw)?.value ?? raw;

  if (mode === 'multiple' || mode === 'tags') {
    const selected = (Array.isArray(value) ? value : value == null || value === '' ? [] : [value]).map(String);
    const add = (raw: string) => {
      const next = raw.trim();
      if (!next || selected.includes(next)) return;
      onChange([...selected.map((item) => (mode === 'tags' ? item : original(item))), mode === 'tags' ? next : original(next)]);
    };
    return (
      <AicserUi>
        <div className={`flex flex-wrap items-center gap-1 rounded-md border border-input bg-background p-1 ${className || ''}`}>
          {selected.map((item) => (
            <Badge key={item} variant="secondary" className="gap-1">
              {combo.find((o) => o.value === item)?.label || item}
              <button
                type="button"
                aria-label={uiText("Remove")}
                onClick={() => onChange(selected.filter((x) => x !== item).map((x) => (mode === 'tags' ? x : original(x))))}
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
          {mode === 'tags' ? (
            <Input
              className="h-7 min-w-[6rem] flex-1 border-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
              placeholder={placeholder}
              disabled={disabled || loading}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ',') {
                  e.preventDefault();
                  const raw = e.currentTarget.value;
                  if (raw.trim()) {
                    add(raw);
                    e.currentTarget.value = '';
                  }
                } else if (e.key === 'Backspace' && !e.currentTarget.value && selected.length) {
                  onChange(selected.slice(0, -1).map((x) => (mode === 'tags' ? x : original(x))));
                }
              }}
              onBlur={(e) => {
                if (!e.currentTarget.value.trim()) return;
                add(e.currentTarget.value);
                e.currentTarget.value = '';
              }}
            />
          ) : null}
          {mode === 'multiple' || combo.length > 0 ? (
            <div className="min-w-[8rem] flex-1">
              <Combobox
                value={null}
                onChange={add}
                options={combo.filter((o) => !selected.includes(o.value))}
                placeholder={placeholder}
                disabled={disabled || loading}
                size="sm"
              />
            </div>
          ) : null}
          {allowClear && selected.length > 0 ? (
            <button type="button" aria-label={uiText("Clear")} className="text-muted-foreground" onClick={() => onChange([])}>
              <X className="size-3.5" />
            </button>
          ) : null}
          {loading ? <Spinner className="size-3" /> : null}
        </div>
      </AicserUi>
    );
  }

  const current = value == null || value === '' ? '' : String(value);
  const withCurrent = current && !combo.some((o) => o.value === current) ? [{ value: current, label: current }, ...combo] : combo;

  if (!showSearch) {
    return (
      <AicserUi>
        <div className={`flex items-center gap-1 ${className || ''}`}>
          <NativeSelect
            className="w-full min-w-0 flex-1"
            size="sm"
            value={current}
            disabled={disabled || loading}
            onChange={(e) => onChange(e.target.value === '' ? undefined : original(e.target.value))}
          >
            {allowClear ? <NativeSelectOption value="">{placeholder || ''}</NativeSelectOption> : null}
            {withCurrent.map((o) => (
              <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
            ))}
          </NativeSelect>
          {allowClear && current ? (
            <button type="button" aria-label={uiText("Clear")} className="text-muted-foreground" onClick={() => onChange(undefined)}>
              <X className="size-3.5" />
            </button>
          ) : null}
          {loading ? <Spinner className="size-3" /> : null}
        </div>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className={`flex items-center gap-1 ${className || ''}`}>
        <div className="min-w-0 flex-1">
          <Combobox
            value={current || null}
            onChange={(next) => onChange(original(next))}
            options={withCurrent}
            placeholder={placeholder}
            disabled={disabled || loading}
            size="sm"
          />
        </div>
        {allowClear && current ? (
          <button type="button" aria-label={uiText("Clear")} className="text-muted-foreground" onClick={() => onChange(undefined)}>
            <X className="size-3.5" />
          </button>
        ) : null}
        {loading ? <Spinner className="size-3" /> : null}
      </div>
    </AicserUi>
  );
}

/* =========================================================
 * Field: Section Label
 * Displays field label with optional required indicator
 * =======================================================*/

interface FieldProps {
  label: string;
  required?: boolean;
  className?: string;
  hint?: string;
}

export const SectionLabel: React.FC<FieldProps> = ({ label, required = false, className = '', hint }) =>
  !label && !hint ? null : (
  <div className={`pp-section-label ${className}`.trim()} style={{ marginBottom: 8 }}>
    <span className="section-label">
      {label}
      {required && <span className="required-star">*</span>}
    </span>
    {hint ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button" className="pp-section-label-tip" aria-label={hint}>
            <Info className="size-3" />
          </button>
        </TooltipTrigger>
        <TooltipContent>{hint}</TooltipContent>
      </Tooltip>
    ) : null}
  </div>
);

/* =========================================================
 * Field: Select
 * Dropdown select with search, loading, and popup styling
 * =======================================================*/

interface SelectFieldProps extends FieldProps {
  value: any;
  onChange: (value: any) => void;
  options: { label: React.ReactNode; value: any }[];
  placeholder?: string;
  /** Shown while dragging a field over this shelf. */
  dropHint?: string;
  disabled?: boolean;
  isLoading?: boolean;
  showSearch?: boolean;
  allowClear?: boolean;
  mode?: 'multiple' | 'tags';
  onFieldDrop?: (field: DashboardFieldDragPayload) => void;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  label,
  required,
  hint,
  value,
  onChange,
  options,
  placeholder = 'Select an option...',
  dropHint,
  disabled = false,
  isLoading = false,
  showSearch = true,
  allowClear,
  mode,
  onFieldDrop,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);

  return (
    <div
      className={`panel-section${isDragOver ? ' field-drop-target-active' : ''}`}
      onDragEnter={(event) => {
        if (disabled || !isDashboardFieldDrag(event.dataTransfer)) return;
        event.preventDefault();
        setIsDragOver(true);
      }}
      onDragOver={(event) => {
        if (disabled || !isDashboardFieldDrag(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDragLeave={() => setIsDragOver(false)}
      onDrop={(event) => {
        if (disabled) return;
        const field = getDashboardFieldDragData(event.dataTransfer);
        if (!field) return;
        event.preventDefault();
        setIsDragOver(false);
        if (onFieldDrop) {
          onFieldDrop(field);
          return;
        }
        onChange(field.columnName);
      }}
    >
      <SectionLabel label={label} required={required} hint={hint} />
      <ShelfSelect
        className="w-full"
        value={value}
        onChange={onChange}
        options={options}
        placeholder={isDragOver ? dropHint || 'Drop field here' : placeholder}
        disabled={disabled}
        loading={isLoading}
        showSearch={showSearch}
        mode={mode}
        allowClear={allowClear ?? !required}
      />
    </div>
  );
};

/* =========================================================
 * Field: Input
 * Standard text or number input field with label
 * =======================================================*/

interface InputFieldProps extends FieldProps {
  value: any;
  onChange: (value: any) => void;
  placeholder?: string;
  type?: string;
  disabled?: boolean;
}

export const InputField: React.FC<InputFieldProps> = ({
  label,
  required,
  hint,
  value,
  onChange,
  placeholder,
  type = 'text',
  disabled = false,
}) => (
  <div className="panel-section">
    <SectionLabel label={label} required={required} hint={hint} />
    <AicserUi>
      <Input
        className="premium-input h-7"
        type={type}
        value={value === 0 ? 0 : (value || '')}
        onChange={(e) => {
          const val = e.target.value;
          onChange(type === 'number' ? (val === '' ? undefined : Number(val)) : val);
        }}
        placeholder={placeholder}
        disabled={disabled}
      />
    </AicserUi>
  </div>
);

/* =========================================================
 * Field: Metric List
 * Power BI like multi-metric selection with aggregation
 * =======================================================*/

export interface MetricItem {
  field: string;
  aggregation: string;
  label?: string;
  computed?: ComputedMetric;
  valueFormat?: MetricValueFormat;
}

interface MetricListFieldProps extends FieldProps {
  metrics: MetricItem[];
  onChange: (metrics: MetricItem[]) => void;
  columnOptions: { label: React.ReactNode; value: string; type?: string }[];
  isLoading?: boolean;
  placeholder?: string;
  dropHint?: string;
  maxItems?: number;
  excludeFields?: string[];
  chartType?: string;
  /** When set (e.g. saved SQL), new metrics use this agg instead of sum/count. */
  defaultAggregation?: string;
  dataSourceId?: string;
  onFieldDrop?: (field: DashboardFieldDragPayload) => void;
}

export const MetricListField: React.FC<MetricListFieldProps> = ({
  label,
  required,
  hint,
  metrics = [],
  onChange,
  columnOptions,
  isLoading = false,
  placeholder = 'Add data fields here',
  dropHint,
  maxItems,
  excludeFields = [],
  chartType,
  defaultAggregation,
  dataSourceId,
  onFieldDrop,
}) => {
  const uiText = useUiText();
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [isFieldDragOver, setIsFieldDragOver] = useState(false);
  const tFormula = useTranslations('formula_editor');
  const [computedEditorOpen, setComputedEditorOpen] = useState(false);
  const [editingComputedIndex, setEditingComputedIndex] = useState<number | null>(null);

  const isLimitReached = maxItems !== undefined && metrics.length >= maxItems;
  const isNumericType = (type?: unknown) => /(int|float|double|decimal|numeric|number|real)/i.test(String(type || ''));
  const isDimensionLikeField = (name?: unknown) => {
    const normalized = String(name || '').toLowerCase();
    return (
      !normalized ||
      isIdentifierColumn(name) ||
      normalized.includes('date') ||
      normalized.includes('month') ||
      normalized.includes('year') ||
      normalized.includes('quarter')
    );
  };

  const handleAddField = (fieldValue: string) => {
    if (!fieldValue) return;

    const selectedColumn = columnOptions.find((opt) => opt.value === fieldValue);
    const defaultAgg =
      defaultAggregation ||
      (chartType === 'scatter'
        ? 'none'
        : isNumericType(selectedColumn?.type) && !isDimensionLikeField(fieldValue)
          ? 'sum'
          : 'count');

    const newMetric: MetricItem = {
      field: fieldValue,
      aggregation: defaultAgg,
    };

    if (maxItems === 1) {
      // For single metrics, just replace the existing one
      onChange([newMetric]);
    } else {
      if (isLimitReached) return;
      onChange([...metrics, newMetric]);
    }
  };

  const handleDroppedField = (field: DashboardFieldDragPayload) => {
    if (onFieldDrop) {
      onFieldDrop(field);
      return;
    }
    handleAddField(field.columnName);
  };

  const handleUpdateAggregation = (index: number, agg: string) => {
    const updated = [...metrics];
    updated[index] = { ...updated[index], aggregation: agg };
    onChange(updated);
  };

  const handleUpdateValueFormat = (index: number, format: MetricValueFormat | 'auto') => {
    const updated = [...metrics];
    updated[index] = {
      ...updated[index],
      valueFormat: format === 'auto' ? undefined : format,
    };
    onChange(updated);
  };

  const handleRemoveField = (index: number) => {
    const updated = metrics.filter((_, i) => i !== index);
    onChange(updated);
  };

  const getAggregationLabel = (val: string) => {
    return METRIC_OPTIONS.find((opt) => opt.value === val)?.label || val;
  };

  const getFormatBadge = (format?: MetricValueFormat) => {
    switch (format) {
      case 'percent':
        return '%';
      case 'compact':
        return 'K';
      case 'currency':
        return '$';
      case 'full':
        return '1,234';
      default:
        return null;
    }
  };

  // Helper to find column label from value
  const getFieldLabel = (fieldValue: string) => {
    return columnOptions.find((opt) => opt.value === fieldValue)?.label || fieldValue;
  };

  // Filter out columns that are already in the metrics list (only for multi-select)
  // PLUS filter out columns that are in the excludeFields list
  const availableOptions =
    maxItems === 1
      ? columnOptions.filter((opt) => !excludeFields.includes(opt.value))
      : columnOptions.filter(
          (opt) => !metrics.some((m) => m.field === opt.value) && !excludeFields.includes(opt.value)
        );

  /* =========================================================
   * Drag and Drop Handlers
   * =======================================================*/

  const handleDragStart = (e: React.DragEvent, index: number) => {
    if (maxItems === 1) return;
    setDraggedIndex(index);
    e.dataTransfer.effectAllowed = 'move';
    const target = e.target as HTMLElement;
    target.style.opacity = '0.4';
  };

  const handleDragEnd = (e: React.DragEvent) => {
    setDraggedIndex(null);
    const target = e.target as HTMLElement;
    target.style.opacity = '1';
  };

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === index) return;
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === dropIndex) return;

    const updatedMetrics = [...metrics];
    const itemToMove = updatedMetrics.splice(draggedIndex, 1)[0];
    updatedMetrics.splice(dropIndex, 0, itemToMove);

    onChange(updatedMetrics);
    setDraggedIndex(null);
  };

  return (
    <div className="panel-section">
      <SectionLabel label={label} required={required} hint={hint} />

      <div
        className={`metric-list-container${isFieldDragOver ? ' field-drop-target-active' : ''}`}
        style={{ display: 'flex', flexDirection: 'column', gap: 1 }}
        onDragEnter={(event) => {
          if (isLimitReached || !isDashboardFieldDrag(event.dataTransfer)) return;
          event.preventDefault();
          setIsFieldDragOver(true);
        }}
        onDragOver={(event) => {
          if (isLimitReached || !isDashboardFieldDrag(event.dataTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={() => setIsFieldDragOver(false)}
        onDrop={(event) => {
          const field = getDashboardFieldDragData(event.dataTransfer);
          if (!field || isLimitReached) return;
          event.preventDefault();
          setIsFieldDragOver(false);
          handleDroppedField(field);
        }}
      >
        {metrics.map((item, index) => {
          const fieldInfo = columnOptions.find((opt) => opt.value === item.field);
          const formatBadge = getFormatBadge(item.valueFormat || item.computed?.format);
          const type = (fieldInfo?.type || '').toLowerCase();
          const isNumeric =
            type.includes('int') ||
            type.includes('float') ||
            type.includes('number') ||
            type.includes('decimal') ||
            type.includes('double') ||
            type.includes('real') ||
            type.includes('numeric');

          const allowNone = chartType === 'scatter' || defaultAggregation === 'none';
          // An identifier is counted, never added up (one already saved with a sum keeps showing what it does).
          const allowedAggregations = isNumeric && !isIdentifierColumn(item.field)
            ? METRIC_OPTIONS.filter((opt) => allowNone || opt.value !== 'none')
            : METRIC_OPTIONS.filter((opt) => {
              if (opt.value === 'none') return allowNone;
              const valString = String(opt.value);
              return ['count', 'distinct_count'].includes(valString);
            });

          const metricTitle = item.computed
            ? `fx ${item.label || item.field}`
            : item.aggregation === 'none'
              ? String(getFieldLabel(item.field))
              : `${getAggregationLabel(item.aggregation)} of ${String(getFieldLabel(item.field))}`;

          return (
            <div
              key={`${item.field}-${index}`}
              draggable={maxItems !== 1}
              onDragStart={(e) => handleDragStart(e, index)}
              onDragEnd={handleDragEnd}
              onDragOver={(e) => handleDragOver(e, index)}
              onDrop={(e) => handleDrop(e, index)}
              className={`metric-item-draggable ${draggedIndex === index ? 'dragging' : ''} ${maxItems === 1 ? 'no-drag' : ''}`}
            >
              <AicserUi>
                <div className="metric-item-ui">
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <button type="button" className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden bg-transparent text-left">
                        {maxItems !== 1 && <GripVertical className="size-3 shrink-0 cursor-grab text-muted-foreground" />}
                        <span className="metric-item-label truncate text-[11px]" title={metricTitle}>
                          {item.computed ? (
                            <><span className="mr-0.5 font-bold text-violet-600">fx</span>{item.label || item.field}</>
                          ) : (
                            item.aggregation === 'none' ? getFieldLabel(item.field) : `${getAggregationLabel(item.aggregation)} of ${String(getFieldLabel(item.field))}`
                          )}
                        </span>
                        <ChevronDown className="size-2.5 shrink-0" />
                      </button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {item.computed ? (
                        <>
                          <DropdownMenuItem onClick={() => { setEditingComputedIndex(index); setComputedEditorOpen(true); }}>
                            {tFormula('edit_menu')}
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem variant="destructive" onClick={() => handleRemoveField(index)}><UiText s="Remove field" /></DropdownMenuItem>
                        </>
                      ) : (
                        <>
                          <DropdownMenuItem variant="destructive" onClick={() => handleRemoveField(index)}><UiText s="Remove field" /></DropdownMenuItem>
                          <DropdownMenuSeparator />
                          {allowedAggregations.map((opt) => (
                            <DropdownMenuItem key={String(opt.value)} onClick={() => handleUpdateAggregation(index, opt.value as string)}>
                              <span className="flex w-full items-center justify-between gap-3">
                                {opt.label}
                                {item.aggregation === opt.value ? <Check className="size-3" /> : null}
                              </span>
                            </DropdownMenuItem>
                          ))}
                          <DropdownMenuSeparator />
                          <DropdownMenuLabel className="text-[11px] opacity-65"><UiText s="Display format" /></DropdownMenuLabel>
                          {(['auto', 'compact', 'currency', 'percent', 'full'] as const).map((fmt) => (
                            <DropdownMenuItem key={`fmt-${fmt}`} onClick={() => handleUpdateValueFormat(index, fmt)}>
                              <span className="flex w-full items-center justify-between gap-3">
                                {fmt === 'auto' ? 'Auto' : fmt.charAt(0).toUpperCase() + fmt.slice(1)}
                                {(item.valueFormat || 'auto') === fmt ? <Check className="size-3" /> : null}
                              </span>
                            </DropdownMenuItem>
                          ))}
                        </>
                      )}
                    </DropdownMenuContent>
                  </DropdownMenu>
                  <div className="metric-item-actions">
                    {item.computed && (
                      <span
                        className="cursor-pointer text-[9px] font-bold leading-none text-violet-600"
                        title={uiText("Computed metric — click to edit")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setEditingComputedIndex(index);
                          setComputedEditorOpen(true);
                        }}
                      >
                        fx
                      </span>
                    )}
                    {formatBadge && (
                      <span
                        className="text-[9px] font-bold leading-none text-muted-foreground"
                        title={`Display format: ${item.valueFormat || item.computed?.format}`}
                      >
                        {formatBadge}
                      </span>
                    )}
                    <button
                      type="button"
                      aria-label={uiText("Remove field")}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveField(index);
                      }}
                    >
                      <X className="size-2.5" />
                    </button>
                  </div>
                </div>
              </AicserUi>
            </div>
          );
        })}

        {!isLimitReached && (
          <div style={{ display: 'flex', gap: 4, marginTop: metrics.length > 0 ? 4 : 0, alignItems: 'center' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <ShelfSelect
                showSearch
                value={null}
                onChange={(fieldValue) => handleAddField(String(fieldValue || ''))}
                options={availableOptions}
                placeholder={isFieldDragOver ? dropHint || 'Drop a number here' : placeholder}
                loading={isLoading}
              />
            </div>
            <button
              type="button"
              className="shrink-0 whitespace-nowrap rounded border border-violet-400 bg-transparent px-2 py-0.5 text-[11px] text-violet-600"
              onClick={() => {
                setEditingComputedIndex(null);
                setComputedEditorOpen(true);
              }}
              title={tFormula('add_tooltip')}
            >
              fx
            </button>
          </div>
        )}

        <ComputedMetricEditor
          open={computedEditorOpen}
          initial={editingComputedIndex != null ? metrics[editingComputedIndex] : undefined}
          columnOptions={columnOptions}
          dataSourceId={dataSourceId}
          onSave={(metric) => {
            if (editingComputedIndex != null) {
              const updated = [...metrics];
              updated[editingComputedIndex] = metric;
              onChange(updated);
            } else {
              onChange([...metrics, metric]);
            }
            setComputedEditorOpen(false);
            setEditingComputedIndex(null);
          }}
          onCancel={() => {
            setComputedEditorOpen(false);
            setEditingComputedIndex(null);
          }}
        />
      </div>
    </div>
  );
};

/* =========================================================
 * Field: Filter List
 * Power BI like filtering system
 * =======================================================*/

export interface FilterItem {
  field: string;
  operator: string;
  value: any;
  type: 'simple' | 'sql';
  sql?: string;
}

interface FilterListFieldProps extends FieldProps {
  filters: FilterItem[];
  onChange: (filters: FilterItem[]) => void;
  columnOptions: { label: React.ReactNode; value: string; type?: string }[];
  isLoading?: boolean;
  placeholder?: string;
  onFieldDrop?: (field: DashboardFieldDragPayload) => void;
  /** Load distinct values for the selected column (visual filter value picker). */
  fetchDistinctValues?: (field: string) => Promise<Array<{ label: string; value: string }>>;
}

export const FilterListField: React.FC<FilterListFieldProps> = ({
  label,
  required,
  hint,
  filters = [],
  onChange,
  columnOptions,
  placeholder,
  onFieldDrop,
  fetchDistinctValues,
}) => {
  const uiText = useUiText();
  const tFilters = useTranslations('dashboards');
  placeholder = placeholder ?? tFilters('filter_add_condition');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [tempFilter, setTempFilter] = useState<FilterItem>({
    field: '',
    operator: '=',
    value: '',
    type: 'simple',
  });
  const [distinctOptions, setDistinctOptions] = useState<Array<{ label: string; value: string }>>([]);
  const [distinctLoading, setDistinctLoading] = useState(false);

  const handleAddFilterClick = () => {
    setEditingIndex(null);
    const field = columnOptions[0]?.value || '';
    setTempFilter({
      field,
      operator: operatorForColumn(columnKind(columnOptions[0]?.type), '='),
      value: '',
      type: 'simple',
    });
    setIsModalOpen(true);
  };

  const handleEditFilter = (index: number) => {
    setEditingIndex(index);
    setTempFilter({ ...filters[index] });
    setIsModalOpen(true);
  };

  // Load distinct values when filter modal opens / field changes
  useEffect(() => {
    if (!isModalOpen || !tempFilter.field || !fetchDistinctValues) {
      setDistinctOptions([]);
      return;
    }
    let cancelled = false;
    setDistinctLoading(true);
    fetchDistinctValues(tempFilter.field)
      .then((opts) => {
        if (!cancelled) setDistinctOptions(opts || []);
      })
      .catch(() => {
        if (!cancelled) setDistinctOptions([]);
      })
      .finally(() => {
        if (!cancelled) setDistinctLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isModalOpen, tempFilter.field, fetchDistinctValues]);

  const handleRemoveFilter = (index: number) => {
    const updated = filters.filter((_, i) => i !== index);
    onChange(updated);
  };

  const handleDroppedField = (field: DashboardFieldDragPayload) => {
    if (onFieldDrop) {
      onFieldDrop(field);
      return;
    }
    onChange([
      ...filters,
      {
        field: field.columnName,
        operator: '=',
        value: '',
        type: 'simple',
      },
    ]);
  };

  const handleSaveFilter = () => {
    if (editingIndex !== null) {
      const updated = [...filters];
      updated[editingIndex] = tempFilter;
      onChange(updated);
    } else {
      onChange([...filters, tempFilter]);
    }
    setIsModalOpen(false);
  };

  const kindOf = (field: string) => columnKind(columnOptions.find((opt) => opt.value === field)?.type);
  const kind = kindOf(tempFilter.field);
  const operatorOptions = operatorsFor(kind).map((op) => ({ value: op.value, label: tFilters(op.labelKey as never) }));
  const valueInput = valueInputFor(kind, tempFilter.operator, distinctOptions.length > 0);
  const listValue = Array.isArray(tempFilter.value)
    ? tempFilter.value
    : tempFilter.value
      ? String(tempFilter.value).split(',').map((v) => v.trim())
      : [];
  const kindMark: Record<ColumnKind, string> = { number: '#', date: '📅', boolean: '✓', text: 'Aa' };

  const dateValue = /^(\d{4}-\d{2}-\d{2})/.exec(String(tempFilter.value ?? ''))?.[1] || '';

  const filterConfigContent = (
    <div style={{ width: 280, padding: '4px 8px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingBottom: 12 }}>
        <div>
          <div className="pp-filter-editor-label">{tFilters('filter_column')}</div>
          <ShelfSelect
            showSearch
            options={columnOptions.map((opt) => ({
              label: `${kindMark[columnKind(opt.type)]} ${nodeText(opt.label) || opt.value}`,
              value: opt.value,
              description: columnKind(opt.type),
            }))}
            value={tempFilter.field}
            onChange={(val) => {
              const field = String(val || '');
              const operator = operatorForColumn(kindOf(field), tempFilter.operator);
              setTempFilter({ ...tempFilter, field, operator, value: ['in', 'not_in'].includes(operator) ? [] : '' });
            }}
            placeholder={tFilters('filter_column_placeholder')}
          />
        </div>
        <div>
          <div className="pp-filter-editor-label">{tFilters('filter_condition')}</div>
          <ShelfSelect
            options={operatorOptions}
            value={tempFilter.operator}
            onChange={(val) => {
              const next = String(val || '');
              let newValue = tempFilter.value;
              const wasIn = ['in', 'not_in'].includes(tempFilter.operator);
              const isIn = ['in', 'not_in'].includes(next);
              if (isIn && !wasIn) {
                newValue = tempFilter.value ? [String(tempFilter.value)] : [];
              } else if (!isIn && wasIn) {
                newValue = Array.isArray(tempFilter.value) ? tempFilter.value[0] ?? '' : String(tempFilter.value);
              }
              setTempFilter({ ...tempFilter, operator: next, value: newValue });
            }}
          />
        </div>
        {valueInput === 'none' ? null : (
          <div>
            <div className="pp-filter-editor-label">{tFilters('filter_value')}</div>
            {valueInput === 'multi' ? (
              <ShelfSelect
                className="filter-select"
                mode={distinctOptions.length ? 'multiple' : 'tags'}
                placeholder={distinctLoading ? tFilters('filter_values_loading') : tFilters('filter_values_pick')}
                loading={distinctLoading}
                value={listValue}
                onChange={(vals) => setTempFilter({ ...tempFilter, value: vals })}
                options={distinctOptions}
                allowClear
                showSearch
              />
            ) : valueInput === 'date' ? (
              <div className="flex items-center gap-1">
                <Input
                  type="date"
                  className="h-7"
                  value={dateValue}
                  onChange={(e) => setTempFilter({ ...tempFilter, value: e.target.value })}
                />
                {dateValue ? (
                  <button type="button" aria-label={uiText("Clear")} className="text-muted-foreground" onClick={() => setTempFilter({ ...tempFilter, value: '' })}>
                    <X className="size-3.5" />
                  </button>
                ) : null}
              </div>
            ) : valueInput === 'number' ? (
              <NumberInput
                className="premium-input w-full"
                value={tempFilter.value === '' || tempFilter.value == null || Number.isNaN(Number(tempFilter.value)) ? null : Number(tempFilter.value)}
                onChange={(val) => setTempFilter({ ...tempFilter, value: val ?? '' })}
              />
            ) : valueInput === 'boolean' ? (
              <Segmented
                label={tFilters('filter_value')}
                size="sm"
                className="w-full"
                options={[
                  { label: tFilters('filter_yes'), value: 'true' },
                  { label: tFilters('filter_no'), value: 'false' },
                ]}
                value={String(tempFilter.value) === 'false' ? 'false' : 'true'}
                onChange={(val) => setTempFilter({ ...tempFilter, value: val })}
              />
            ) : valueInput === 'pick' ? (
              <ShelfSelect
                showSearch
                allowClear
                placeholder={distinctLoading ? tFilters('filter_values_loading') : tFilters('filter_value_pick')}
                loading={distinctLoading}
                options={distinctOptions}
                value={tempFilter.value != null && tempFilter.value !== '' ? String(tempFilter.value) : undefined}
                onChange={(val) => setTempFilter({ ...tempFilter, value: val ?? '' })}
              />
            ) : (
              <Input
                className="premium-input h-7"
                placeholder={tFilters('filter_value_type')}
                value={String(tempFilter.value ?? '')}
                onChange={(e) => setTempFilter({ ...tempFilter, value: e.target.value })}
              />
            )}
          </div>
        )}
      </div>
      <div className="mt-3 flex justify-end gap-2 border-t border-border pt-3">
        <Button size="sm" variant="outline" onClick={() => setIsModalOpen(false)}>{tFilters('filter_cancel')}</Button>
        <Button
          size="sm"
          onClick={handleSaveFilter}
          disabled={!tempFilter.field || (valueInput !== 'none' && (tempFilter.value === '' || tempFilter.value == null || (Array.isArray(tempFilter.value) && tempFilter.value.length === 0)))}
        >
          {tFilters('filter_apply')}
        </Button>
      </div>
    </div>
  );

  /** "Region is one of North, South" — the saved condition in words. */
  const describeFilter = (filter: FilterItem) => {
    if (filter.type === 'sql') return tFilters('filter_custom_sql');
    const k = kindOf(filter.field);
    const opKey = operatorLabelKey(k, filter.operator);
    const op = opKey ? tFilters(opKey as never) : filter.operator;
    if (filter.operator === 'is_null' || filter.operator === 'is_not_null') return op;
    const v = Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value ?? '');
    const shown = k === 'boolean' ? (v === 'false' ? tFilters('filter_no') : tFilters('filter_yes')) : v;
    return `${op} ${shown}`;
  };

  return (
    <AicserUi>
    <div className="panel-section">
      <SectionLabel label={label} required={required} hint={hint} />

      <div
        className="metric-list-container"
        style={{ display: 'flex', flexDirection: 'column', gap: 6 }}
        onDragOver={(event) => {
          if (!isDashboardFieldDrag(event.dataTransfer)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={(event) => {
          const field = getDashboardFieldDragData(event.dataTransfer);
          if (!field) return;
          event.preventDefault();
          handleDroppedField(field);
        }}
      >
        {filters.map((filter, index) => (
          <Popover
            key={index}
            open={isModalOpen && editingIndex === index}
            onOpenChange={(open) => {
              if (open) handleEditFilter(index);
              else setIsModalOpen(false);
            }}
          >
            <PopoverTrigger asChild>
              <div className="metric-item-ui" style={{ cursor: 'pointer' }}>
                <div style={{ display: 'flex', alignItems: 'center', overflow: 'hidden', gap: 8, flex: 1 }}>
                  <div className="filter-item-details">
                    <span className="filter-item-field">
                      {columnOptions.find(opt => opt.value === filter.field)?.label || filter.field}
                    </span>
                    <span className="filter-item-condition">{describeFilter(filter)}</span>
                  </div>
                </div>
                <div className="metric-item-actions">
                  <button
                    type="button"
                    aria-label={uiText("Remove")}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleRemoveFilter(index);
                    }}
                  >
                    <X className="size-2.5" />
                  </button>
                </div>
              </div>
            </PopoverTrigger>
            <PopoverContent side="left" align="start" className="filter-popover w-auto">
              <div className="border-b border-border pb-2 text-[13px] font-semibold">{tFilters('filter_edit_title')}</div>
              {filterConfigContent}
            </PopoverContent>
          </Popover>
        ))}

        <Popover
          open={isModalOpen && editingIndex === null}
          onOpenChange={(open) => {
            if (open) handleAddFilterClick();
            else setIsModalOpen(false);
          }}
        >
          <PopoverTrigger asChild>
            <button type="button" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'h-8 w-full border-dashed text-xs text-muted-foreground' })}>
              <Plus className="size-3" />
              {placeholder}
            </button>
          </PopoverTrigger>
          <PopoverContent side="left" align="start" className="filter-popover w-auto">
            <div className="pb-2 text-[13px] font-semibold">{tFilters('filter_add_title')}</div>
            {filterConfigContent}
          </PopoverContent>
        </Popover>
      </div>
    </div>
    </AicserUi>
  );
};

/* =========================================================
 * Field: Metric Filter List
 * Filter aggregated metrics (HAVING clause)
 * =======================================================*/

interface MetricFilterListFieldProps extends FieldProps {
  filters: any[];
  onChange: (filters: any[]) => void;
  metricOptions: { label: string; value: string; field: string; aggregation: string }[];
  isLoading?: boolean;
  placeholder?: string;
}

export const MetricFilterListField: React.FC<MetricFilterListFieldProps> = ({
  label,
  required,
  hint,
  filters = [],
  onChange,
  metricOptions = [],
  isLoading = false,
  placeholder = 'Add filters here',
}) => {
  const uiText = useUiText();
  void isLoading;
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [tempFilter, setTempFilter] = useState<any>({
    field: '',
    aggregation: 'sum',
    operator: '=',
    value: '',
  });

  const handleAddFilterClick = () => {
    setEditingIndex(null);
    const firstMetric = metricOptions[0];
    setTempFilter({
      field: firstMetric?.field || '',
      aggregation: firstMetric?.aggregation || 'sum',
      operator: '>',
      value: '',
    });
    setIsModalOpen(true);
  };

  const handleEditFilter = (index: number) => {
    setEditingIndex(index);
    setTempFilter({ ...filters[index] });
    setIsModalOpen(true);
  };

  const handleRemoveFilter = (index: number) => {
    const updated = filters.filter((_, i) => i !== index);
    onChange(updated);
  };

  const handleSaveFilter = () => {
    if (editingIndex !== null) {
      const updated = [...filters];
      updated[editingIndex] = tempFilter;
      onChange(updated);
    } else {
      onChange([...filters, tempFilter]);
    }
    setIsModalOpen(false);
  };

  const filterConfigContent = (
    <div style={{ width: 280, padding: '4px 8px' }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingBottom: 12 }}>
        <div>
          <div className="mb-1 text-[11px] text-muted-foreground"><UiText s="Metric" /></div>
          <ShelfSelect
            showSearch
            options={metricOptions.map(opt => ({
              label: opt.label,
              value: `${opt.field}|${opt.aggregation}`
            }))}
            value={`${tempFilter.field}|${tempFilter.aggregation}`}
            onChange={(val) => {
              const [field, aggregation] = String(val || '').split('|');
              setTempFilter({ ...tempFilter, field, aggregation });
            }}
            placeholder={uiText("Select metric")}
          />
        </div>
        <div>
          <div className="mb-1 text-[11px] text-muted-foreground"><UiText s="Operator" /></div>
          <ShelfSelect
            options={[
              { label: 'Equal (=)', value: '=' },
              { label: 'Not equal (≠)', value: '!=' },
              { label: 'Greater than (>)', value: '>' },
              { label: 'Greater or equal (≥)', value: '>=' },
              { label: 'Less than (<)', value: '<' },
              { label: 'Less or equal (≤)', value: '<=' },
            ]}
            value={tempFilter.operator}
            onChange={(val) => setTempFilter({ ...tempFilter, operator: val })}
            placeholder={uiText("Select operator")}
          />
        </div>
        <div>
          <div className="mb-1 text-[11px] text-muted-foreground"><UiText s="Value" /></div>
          <Input
            className="premium-input h-7"
            type="number"
            placeholder={uiText("Metric value")}
            value={tempFilter.value}
            onChange={(e) => setTempFilter({ ...tempFilter, value: e.target.value })}
          />
        </div>
      </div>
      <div className="mt-3 flex justify-end gap-2 border-t border-border pt-3">
        <Button size="sm" variant="outline" onClick={() => setIsModalOpen(false)}><UiText s="Close" /></Button>
        <Button size="sm" onClick={handleSaveFilter}><UiText s="Save" /></Button>
      </div>
    </div>
  );

  return (
    <AicserUi>
    <div className="panel-section">
      <SectionLabel label={label} required={required} hint={hint} />

      <div className="metric-list-container" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
        {filters.map((filter, index) => {
          const metricLabel = metricOptions.find(opt => opt.field === filter.field && opt.aggregation === filter.aggregation)?.label || 
                            `${filter.aggregation} of ${filter.field}`;
          return (
            <Popover
              key={index}
              open={isModalOpen && editingIndex === index}
              onOpenChange={(open) => {
                if (open) handleEditFilter(index);
                else setIsModalOpen(false);
              }}
            >
              <PopoverTrigger asChild>
                <div className="metric-item-ui" style={{ cursor: 'pointer' }}>
                  <div style={{ display: 'flex', alignItems: 'center', overflow: 'hidden', gap: 8, flex: 1 }}>
                    <div className="filter-item-details">
                      <span className="filter-item-field">{metricLabel}</span>
                      <span className="filter-item-condition">
                        {filter.operator} {filter.value}
                      </span>
                    </div>
                  </div>
                  <div className="metric-item-actions">
                    <button
                      type="button"
                      aria-label={uiText("Remove")}
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        handleRemoveFilter(index);
                      }}
                    >
                      <X className="size-2.5" />
                    </button>
                  </div>
                </div>
              </PopoverTrigger>
              <PopoverContent side="left" align="start" className="filter-popover w-auto">
                <div className="mb-1 text-[13px] font-semibold"><UiText s="Edit Metric Filter" /></div>
                {filterConfigContent}
              </PopoverContent>
            </Popover>
          );
        })}

        <Popover
          open={isModalOpen && editingIndex === null}
          onOpenChange={(open) => {
            if (open) handleAddFilterClick();
            else setIsModalOpen(false);
          }}
        >
          <PopoverTrigger asChild>
            <button type="button" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'h-8 w-full border-dashed text-xs text-muted-foreground' })}>
              <Plus className="size-3" />
              {placeholder}
            </button>
          </PopoverTrigger>
          <PopoverContent side="left" align="start" className="filter-popover w-auto">
            <div className="text-[13px] font-semibold"><UiText s="Add Metric Filter" /></div>
            {filterConfigContent}
          </PopoverContent>
        </Popover>
      </div>
    </div>
    </AicserUi>
  );
};

/* =========================================================
 * Field: Toggle
 * Boolean switch control
 * =======================================================*/

interface ToggleFieldProps extends FieldProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}

export const ToggleField: React.FC<ToggleFieldProps> = ({ label, checked, onChange, disabled = false }) => (
  <AicserUi>
    <div className="toggle-wrapper" style={{ marginBottom: 16 }}>
      <span className="section-label">{label}</span>
      <Switch checked={checked} onCheckedChange={(next) => onChange(next === true)} disabled={disabled} />
    </div>
  </AicserUi>
);

/* =========================================================
 * Field: Segmented
 * Segmented control for enum-like selections
 * =======================================================*/

interface SegmentedFieldProps extends FieldProps {
  value: any;
  onChange: (value: any) => void;
  options: SegmentedOption[];
  disabled?: boolean;
  block?: boolean;
}

export const SegmentedField: React.FC<SegmentedFieldProps> = ({
  label,
  value,
  onChange,
  options,
  disabled = false,
  block = true,
}) => (
  <AicserUi>
    <div className="panel-section">
      <SectionLabel label={label} />
      <Segmented
        label={label}
        size="sm"
        className={block ? 'w-full' : undefined}
        options={options.map((option) => ({ label: option.label, value: String(option.value), disabled }))}
        value={String(value)}
        onChange={(next) => {
          const original = options.find((option) => String(option.value) === next);
          onChange(original ? original.value : next);
        }}
      />
    </div>
  </AicserUi>
);

/* =========================================================
 * Field: Checkbox
 * Single checkbox field
 * =======================================================*/

interface CheckboxFieldProps {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  className?: string;
  /** One short sentence, shown on hover of the ⓘ after the label. */
  hint?: string;
}

export const CheckboxField: React.FC<CheckboxFieldProps> = ({ label, checked, onChange, className = '', hint }) => (
  <AicserUi>
    <label className={`checkbox-item ${className} inline-flex items-center gap-2`}>
      <Checkbox checked={checked === true} onCheckedChange={(next) => onChange(next === true)} />
      <span>{label}</span>
      {hint ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <button type="button" className="pp-section-label-tip" aria-label={hint} onClick={(e) => e.preventDefault()}>
              <Info className="size-3" />
            </button>
          </TooltipTrigger>
          <TooltipContent>{hint}</TooltipContent>
        </Tooltip>
      ) : null}
    </label>
  </AicserUi>
);

/* =========================================================
 * Field: Text Input
 * Basic text input field
 * =======================================================*/

interface TextInputFieldProps extends FieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export const TextInputField: React.FC<TextInputFieldProps> = ({
  label,
  required,
  hint,
  value,
  onChange,
  placeholder = '',
}) => (
  <div className="panel-section">
    <SectionLabel label={label} required={required} hint={hint} />
    <AicserUi>
      <Input className="h-7" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </AicserUi>
  </div>
);

/* =========================================================
 * Field: Text Area
 * Multiline text input field
 * =======================================================*/

interface TextAreaFieldProps extends FieldProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
}

export const TextAreaField: React.FC<TextAreaFieldProps> = ({
  label,
  required,
  value,
  onChange,
  placeholder = '',
  rows = 4,
}) => (
  <div className="panel-section">
    <SectionLabel label={label} required={required} />
    <AicserUi>
      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        rows={rows}
      />
    </AicserUi>
  </div>
);

/* =========================================================
 * Field: Color Palette
 * Theme color palette selection for charts
 * =======================================================*/

import {
  CHART_PALETTE_CATALOG,
  WIDGET_PALETTE_INHERIT,
  isWidgetPaletteInherited,
} from '../utils/chartPaletteCatalog';
import { UiText, useUiText } from '@/lib/i18n/uiText';

interface ColorPaletteFieldProps extends FieldProps {
  value: string;
  chartOptions?: any;
  dashboardDefaultPalette?: string;
  onChange: (value: string) => void;
  onUpdateChartOptions?: (updates: Record<string, any>) => void;
}

export const ColorPaletteField: React.FC<ColorPaletteFieldProps> = ({
  label,
  value,
  chartOptions,
  dashboardDefaultPalette,
  onChange,
  onUpdateChartOptions,
}) => {
  const t = useTranslations('dashboards');
  const inheritPaletteId =
    dashboardDefaultPalette && CHART_PALETTE_CATALOG.some((p) => p.id === dashboardDefaultPalette)
      ? dashboardDefaultPalette
      : 'default';
  const inheritPalette = CHART_PALETTE_CATALOG.find((p) => p.id === inheritPaletteId);

  const renderSwatches = (colors: readonly string[]) =>
    colors.length > 0 ? (
      <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
        {colors.map((color: string, idx: number) => (
          <div
            key={idx}
            style={{
              width: 12,
              height: 12,
              backgroundColor: color,
              borderRadius: 2,
              border: '1px solid #e0e0e0',
            }}
          />
        ))}
      </div>
    ) : null;

  const selectValue = isWidgetPaletteInherited(value) ? WIDGET_PALETTE_INHERIT : value;
  const applyPalette = (val: string) => {
    if (onUpdateChartOptions) {
      if (val === 'custom') {
        onUpdateChartOptions({
          colorPalette: 'custom',
          customColor: chartOptions?.customColor || '#00c2cb',
          customPalette: chartOptions?.customPalette || generateShades(chartOptions?.customColor || '#00c2cb'),
        });
      } else if (val === WIDGET_PALETTE_INHERIT) {
        onUpdateChartOptions({
          colorPalette: WIDGET_PALETTE_INHERIT,
          customColor: undefined,
          customPalette: undefined,
          paletteInverted: false,
        });
      } else {
        onUpdateChartOptions({
          colorPalette: val,
          customColor: undefined,
          customPalette: undefined,
          paletteInverted: false,
        });
      }
    } else {
      onChange(val === WIDGET_PALETTE_INHERIT ? WIDGET_PALETTE_INHERIT : val);
    }
  };

  return (
    <AicserUi>
      <div className="panel-section">
        <SectionLabel label={label} />
        <Combobox
          value={selectValue}
          placeholder={t('palette_select_placeholder')}
          onChange={applyPalette}
          options={[
            {
              value: WIDGET_PALETTE_INHERIT,
              label: t('palette_inherit_dashboard'),
              icon: inheritPalette ? renderSwatches(inheritPalette.colors) : undefined,
            },
            ...CHART_PALETTE_CATALOG.map((palette) => ({
              value: palette.id,
              label: palette.labelKey ? t(palette.labelKey as 'palette_default') : String((palette as { label?: string }).label || (palette as { id: string }).id),
              icon: renderSwatches(palette.colors),
            })),
            { value: 'custom', label: t('palette_custom') },
          ]}
        />
      </div>
    </AicserUi>
  );
};

/* =========================================================
 * Field: Color Picker (Theme Generator)
 * Custom color selection with shaded palette generation
 * =======================================================*/

interface ColorPickerFieldProps extends FieldProps {
  value: string;
  inverted?: boolean;
  onChange: (color: string, palette: string[], inverted: boolean) => void;
}

export const ColorPickerField: React.FC<ColorPickerFieldProps> = ({ 
  label, 
  value, 
  inverted = false, 
  onChange 
}) => {
  const shades = generateShades(value);
  const palettes = {
    normal: shades,
    reversed: [...shades].reverse()
  };

  const handleBaseColorChange = (color: string) => {
    const newShades = generateShades(color);
    const activePalette = inverted ? [...newShades].reverse() : newShades;
    onChange(color, activePalette, inverted);
  };

  const handleInversionChange = (isInverted: boolean) => {
    const activePalette = isInverted ? [...palettes.normal].reverse() : palettes.normal;
    onChange(value, activePalette, isInverted);
  };

  const renderPaletteRow = (paletteColors: string[], invertedChoice: boolean) => (
    <div className="rounded-lg border border-border px-2.5 py-2 has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-primary/10">
      <RadioGroupItem value={invertedChoice ? 'reversed' : 'normal'}>
        <span className="w-8 text-[11px] font-medium text-muted-foreground"><UiText s="Less" /></span>
        <span style={{ display: 'flex', gap: 3, flex: 1 }}>
          {paletteColors.map((c, i) => (
            <span key={i} style={{ flex: 1, height: 18, borderRadius: 3, backgroundColor: c, border: '1px solid rgba(0,0,0,0.05)' }} />
          ))}
        </span>
        <span className="w-8 text-[11px] font-medium text-muted-foreground"><UiText s="More" /></span>
      </RadioGroupItem>
    </div>
  );

  return (
    <AicserUi>
      <div className="panel-section">
        <SectionLabel label={label} />
        <div className="mb-1 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2">
            <input
              type="color"
              aria-label={label}
              value={pickerHex(value)}
              onChange={(e) => handleBaseColorChange(e.target.value)}
              className="h-7 w-8 cursor-pointer rounded-md border border-input bg-transparent p-0.5"
            />
            <span className="font-mono text-xs">{pickerHex(value)}</span>
          </span>
          <Button variant="link" size="sm" className="px-0 text-[11px] text-muted-foreground" onClick={() => handleBaseColorChange('#00c2cb')}>
            <UiText s="Reset" />
          </Button>
        </div>
        <div className="text-xs font-semibold"><UiText s="Palette Generation" /></div>
        <RadioGroup value={inverted ? 'reversed' : 'normal'} onValueChange={(next) => handleInversionChange(next === 'reversed')}>
          {renderPaletteRow(palettes.normal, false)}
          {renderPaletteRow(palettes.reversed, true)}
        </RadioGroup>
      </div>
    </AicserUi>
  );
};

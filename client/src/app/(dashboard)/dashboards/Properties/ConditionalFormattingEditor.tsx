'use client';

import React from 'react';
import { Paintbrush, Plus, Trash2, Type } from 'lucide-react';
import { nanoid } from 'nanoid';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Separator } from '@/components/aicser-ui/separator';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { Badge } from '@/components/aicser-ui/badge';
import { UiText, useUiText } from '@/lib/i18n/uiText';

export interface ConditionalFormattingRule {
  id: string;
  /** Column key: 'x', 'y', series name, or '*' for whole-row */
  column: string;
  operator:
    | 'gt'
    | 'lt'
    | 'gte'
    | 'lte'
    | 'eq'
    | 'neq'
    | 'contains'
    | 'not_empty'
    | 'is_empty';
  /** Value to compare against (stored as string, parsed at render time) */
  value: string;
  bgColor?: string;
  textColor?: string;
  bold?: boolean;
  applyTo: 'cell' | 'row';
}

interface ColumnOption {
  label: string;
  value: string;
}

interface ConditionalFormattingEditorProps {
  rules: ConditionalFormattingRule[];
  onChange: (rules: ConditionalFormattingRule[]) => void;
  /** Available columns derived from chartQuery */
  columnOptions: ColumnOption[];
}

const OPERATOR_OPTIONS = [
  { label: '> greater than', value: 'gt' },
  { label: '< less than', value: 'lt' },
  { label: '≥ at least', value: 'gte' },
  { label: '≤ at most', value: 'lte' },
  { label: '= equals', value: 'eq' },
  { label: '≠ not equal', value: 'neq' },
  { label: 'contains', value: 'contains' },
  { label: 'is empty', value: 'is_empty' },
  { label: 'is not empty', value: 'not_empty' },
];

const VALUE_FREE_OPERATORS = new Set(['is_empty', 'not_empty']);

function pickerHex(value?: string): string {
  const trimmed = String(value ?? '').trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [r, g, b] = [trimmed[1], trimmed[2], trimmed[3]];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return '#000000';
}

function defaultRule(columnOptions: ColumnOption[]): ConditionalFormattingRule {
  return {
    id: nanoid(8),
    column: columnOptions[0]?.value ?? 'y',
    operator: 'gt',
    value: '',
    bgColor: '#fff7e6',
    textColor: undefined,
    bold: false,
    applyTo: 'cell',
  };
}

export const ConditionalFormattingEditor: React.FC<ConditionalFormattingEditorProps> = ({
  rules,
  onChange,
  columnOptions,
}) => {
  const uiText = useUiText();
  const updateRule = (id: string, patch: Partial<ConditionalFormattingRule>) => {
    onChange(rules.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  };

  const removeRule = (id: string) => {
    onChange(rules.filter((r) => r.id !== id));
  };

  const addRule = () => {
    onChange([...rules, defaultRule(columnOptions)]);
  };

  if (rules.length === 0) {
    return (
      <AicserUi>
        <div className="flex flex-col gap-2">
          <span className="text-xs text-muted-foreground">
            <UiText s="Highlight cells or rows based on value conditions." />
          </span>
          <Button size="sm" variant="outline" className="w-full border-dashed" onClick={addRule}>
            <Plus /> <UiText s="Add Rule" />
          </Button>
        </div>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className="flex flex-col gap-3">
        <span className="text-xs text-muted-foreground">
          <UiText s="Rules are evaluated top-to-bottom; first match wins." />
        </span>

        {rules.map((rule, index) => (
          <div key={rule.id} className="cf-rule-card">
            <div className="cf-rule-header">
              <Badge variant="secondary"><UiText s="Rule" /> {index + 1}</Badge>
              <div className="flex items-center gap-1">
                <NativeSelect
                  size="sm"
                  className="w-[4.5rem]"
                  aria-label={uiText("Apply to")}
                  value={rule.applyTo}
                  onChange={(e) => updateRule(rule.id, { applyTo: e.target.value as 'cell' | 'row' })}
                >
                  <NativeSelectOption value="cell"><UiText s="Cell" /></NativeSelectOption>
                  <NativeSelectOption value="row"><UiText s="Row" /></NativeSelectOption>
                </NativeSelect>
                <Button variant="ghost" size="icon-sm" aria-label={uiText("Remove rule")} onClick={() => removeRule(rule.id)}>
                  <Trash2 />
                </Button>
              </div>
            </div>

            <div className="cf-rule-condition">
              <NativeSelect
                size="sm"
                className="min-w-[5.5rem] flex-1"
                aria-label={uiText("Column")}
                value={rule.column}
                onChange={(e) => updateRule(rule.id, { column: e.target.value })}
              >
                {columnOptions.map((o) => (
                  <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                ))}
              </NativeSelect>
              <NativeSelect
                size="sm"
                className="min-w-[7rem]"
                aria-label={uiText("Operator")}
                value={rule.operator}
                onChange={(e) => updateRule(rule.id, { operator: e.target.value as ConditionalFormattingRule['operator'] })}
              >
                {OPERATOR_OPTIONS.map((o) => (
                  <NativeSelectOption key={o.value} value={o.value}>{o.label}</NativeSelectOption>
                ))}
              </NativeSelect>
              {!VALUE_FREE_OPERATORS.has(rule.operator) && (
                <Input
                  value={rule.value}
                  onChange={(e) => updateRule(rule.id, { value: e.target.value })}
                  placeholder="value"
                  className="w-[4.5rem]"
                />
              )}
            </div>

            <div className="cf-rule-style">
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button size="icon-sm" variant="outline" aria-label={uiText("Background color")} style={{ background: rule.bgColor || 'transparent' }}>
                          <Paintbrush />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto">
                        <input
                          type="color"
                          aria-label={uiText("Background color")}
                          value={pickerHex(rule.bgColor)}
                          onChange={(e) => updateRule(rule.id, { bgColor: e.target.value })}
                        />
                      </PopoverContent>
                    </Popover>
                  </span>
                </TooltipTrigger>
                <TooltipContent><UiText s="Background color" /></TooltipContent>
              </Tooltip>
              <Tooltip>
                <TooltipTrigger asChild>
                  <span>
                    <Popover>
                      <PopoverTrigger asChild>
                        <Button
                          size="icon-sm"
                          variant="outline"
                          aria-label={uiText("Text color")}
                          style={{ borderBottom: rule.textColor ? `3px solid ${rule.textColor}` : undefined }}
                        >
                          <Type />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent className="w-auto">
                        <input
                          type="color"
                          aria-label={uiText("Text color")}
                          value={pickerHex(rule.textColor || '#000000')}
                          onChange={(e) => updateRule(rule.id, { textColor: e.target.value })}
                        />
                      </PopoverContent>
                    </Popover>
                  </span>
                </TooltipTrigger>
                <TooltipContent><UiText s="Text color" /></TooltipContent>
              </Tooltip>
              <label className="flex items-center gap-2 text-xs">
                <Checkbox checked={rule.bold === true} onCheckedChange={(checked) => updateRule(rule.id, { bold: checked === true })} />
                <UiText s="Bold" />
              </label>
              {(rule.bgColor || rule.textColor || rule.bold) && (
                <Button
                  variant="link"
                  size="sm"
                  className="px-0 text-xs"
                  onClick={() => updateRule(rule.id, { bgColor: undefined, textColor: undefined, bold: false })}
                >
                  <UiText s="Clear style" />
                </Button>
              )}
            </div>
          </div>
        ))}

        <Separator />

        <Button size="sm" variant="outline" className="w-full border-dashed" onClick={addRule}>
          <Plus /> <UiText s="Add Rule" />
        </Button>
      </div>
    </AicserUi>
  );
};

export default ConditionalFormattingEditor;

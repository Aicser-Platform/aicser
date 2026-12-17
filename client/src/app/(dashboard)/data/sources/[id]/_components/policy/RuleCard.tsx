'use client';

import React from 'react';
import { Trash2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import AccessSentence from '../AccessSentence';
import type { SchemaInfo } from '@/stores/useDataSourceStore';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import {
  RLS_OPERATORS,
  RLS_VALUE_TYPES,
  attributeKeyOptions,
  columnOptionsFor,
  isNullOperator,
  tableOptionsFor,
  type RuleFormValue,
} from './policyFormRules';

/**
 * One row filter rule: table / column / operator / value type / value, plus
 * the sentence that reads it back in plain English. Holds no state of its
 * own — it reports the whole next rule upward on every field edit.
 */
export const RuleCard: React.FC<{
  index: number;
  rule: RuleFormValue;
  schema: SchemaInfo | null;
  /** Keys available for the currently-simulated project (project_attribute rows). */
  projectAttributeKeys?: string[];
  /** False disables + explains the delete button — a policy needs at least one rule. */
  canRemove?: boolean;
  onChange: (rule: RuleFormValue) => void;
  onRemove: () => void;
}> = ({ index, rule, schema, projectAttributeKeys = [], canRemove = true, onChange, onRemove }) => {
  const t = useTranslations('data_source_detail');
  const schemaTables = tableOptionsFor(schema);
  const schemaAvailable = schemaTables.length > 0;
  const columnOptions = columnOptionsFor(schema, rule.table_name ?? '');
  const operator = rule.operator ?? 'eq';
  const valueType = rule.value_type ?? 'user_attribute';

  const set = <K extends keyof RuleFormValue>(key: K, value: RuleFormValue[K]) => {
    onChange({ ...rule, [key]: value });
  };

  return (
    <AicserUi>
      <Card className="mb-2.5">
        <CardContent>
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13px] font-medium">{t('rule_n', { n: index + 1 })}</span>
            <Tooltip>
              <TooltipTrigger asChild>
                <span>
                  <Button variant="ghost" size="icon-sm" disabled={!canRemove} onClick={onRemove} aria-label={t('policy_editor_last_rule_hint')}>
                    <Trash2 />
                  </Button>
                </span>
              </TooltipTrigger>
              {canRemove ? null : <TooltipContent>{t('policy_editor_last_rule_hint')}</TooltipContent>}
            </Tooltip>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
            <label className="flex flex-col gap-1 text-[13px] lg:col-span-3">
              {t('data_source_rls_table')}
              {schemaAvailable ? (
                <Combobox
                  value={rule.table_name || undefined}
                  onChange={(value) => set('table_name', value)}
                  options={schemaTables}
                  aria-label={t('data_source_rls_table')}
                />
              ) : (
                <Input
                  placeholder={t('data_source_rls_table')}
                  value={rule.table_name}
                  onChange={(event) => set('table_name', event.target.value)}
                />
              )}
            </label>
            <label className="flex flex-col gap-1 text-[13px] lg:col-span-3">
              {t('data_source_rls_column')}
              {schemaAvailable ? (
                <Combobox
                  value={rule.column_name || undefined}
                  onChange={(value) => set('column_name', value)}
                  options={columnOptions}
                  aria-label={t('data_source_rls_column')}
                />
              ) : (
                <Input
                  placeholder={t('data_source_rls_column')}
                  value={rule.column_name}
                  onChange={(event) => set('column_name', event.target.value)}
                />
              )}
            </label>
            <label className="flex flex-col gap-1 text-[13px] lg:col-span-2">
              {t('data_source_rls_operator')}
              <NativeSelect
                className="w-full"
                value={operator}
                aria-label={t('data_source_rls_operator')}
                onChange={(event) => set('operator', event.target.value as RuleFormValue['operator'])}
              >
                {RLS_OPERATORS.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {t(`data_source_rls_operator_${value}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <label className="flex flex-col gap-1 text-[13px] lg:col-span-2">
              {t('data_source_rls_value_type')}
              <NativeSelect
                className="w-full"
                value={valueType}
                aria-label={t('data_source_rls_value_type')}
                onChange={(event) => set('value_type', event.target.value as RuleFormValue['value_type'])}
              >
                {RLS_VALUE_TYPES.map((value) => (
                  <NativeSelectOption key={value} value={value}>
                    {t(`data_source_rls_value_type_${value}`)}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </label>
            <div className="flex flex-col gap-1 text-[13px] lg:col-span-2">
              {!isNullOperator(operator) ? (
                <>
                  <span>{valueType === 'fixed' ? t('data_source_rls_value') : t('attribute_key_label')}</span>
                  {valueType === 'fixed' ? (
                    <Input
                      placeholder={t('data_source_rls_value_fixed_placeholder')}
                      value={rule.value}
                      onChange={(event) => set('value', event.target.value)}
                    />
                  ) : (
                    <span className="flex items-center gap-1">
                      <Combobox
                        value={rule.value || undefined}
                        placeholder={t('data_source_rls_value_attribute_placeholder')}
                        onChange={(value) => set('value', value ?? '')}
                        options={attributeKeyOptions(valueType, projectAttributeKeys)}
                        aria-label={t('attribute_key_label')}
                      />
                      {rule.value ? (
                        <Button variant="ghost" size="icon-sm" aria-label={t('attribute_key_label')} onClick={() => set('value', '')}>
                          <X />
                        </Button>
                      ) : null}
                    </span>
                  )}
                </>
              ) : null}
            </div>
          </div>
          <AccessSentence rule={rule} />
        </CardContent>
      </Card>
    </AicserUi>
  );
};

export default RuleCard;

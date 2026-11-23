'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import type { DataSourceCLSPolicy, DataSourceGrantPermission } from '@/api/dataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';

export const COLUMN_ACCESS_UNSET = '__unset__';
export const COLUMN_ACCESS_ALL = '__all__';

export type ColumnAccessValue = string;

export const requiresColumnAccess = (permissions: DataSourceGrantPermission[]): boolean =>
  permissions.includes('query');

export const toClsPolicyId = (value: ColumnAccessValue): string | null => {
  if (value === COLUMN_ACCESS_UNSET) {
    throw new Error('Column access must be chosen before a grant can be saved');
  }
  return value === COLUMN_ACCESS_ALL ? null : value;
};

export const fromClsPolicyId = (policyId?: string | null): ColumnAccessValue =>
  policyId ? policyId : COLUMN_ACCESS_ALL;

export const ColumnAccessSelect: React.FC<{
  value: ColumnAccessValue;
  onChange: (value: ColumnAccessValue) => void;
  policies: DataSourceCLSPolicy[];
  disabled?: boolean;
  style?: React.CSSProperties;
}> = ({ value, onChange, policies, disabled, style }) => {
  const t = useTranslations('data_source_detail');

  return (
    <AicserUi>
      <NativeSelect
        value={value}
        disabled={disabled}
        aria-label={t('column_access_choose')}
        className="min-w-[260px]"
        style={style}
        onChange={(event) => onChange(event.target.value)}
      >
        {value === COLUMN_ACCESS_UNSET ? (
          <NativeSelectOption value={COLUMN_ACCESS_UNSET} disabled>
            {t('column_access_choose')}
          </NativeSelectOption>
        ) : null}
        <NativeSelectOption value={COLUMN_ACCESS_ALL}>{t('column_access_all_columns')}</NativeSelectOption>
        {policies.map((policy) => (
          <NativeSelectOption key={policy.id} value={policy.id}>
            {policy.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </AicserUi>
  );
};

export default ColumnAccessSelect;

'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import type { DataSourceGrantPermission, DataSourceRLSPolicy } from '@/api/dataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';

export const ROW_ACCESS_UNSET = '__unset__';
export const ROW_ACCESS_ALL = '__all__';

export type RowAccessValue = string;

type BypassCandidate = {
  permissions: DataSourceGrantPermission[];
  rls_policy_id?: string | null;
};

/**
 * RLS only wraps query execution, so a grant without `query` can never bypass it.
 * This mirrors apply_sql_rls, which reaches its bypass check only for grants
 * returned by get_applicable_grants(..., DATA_SOURCE_PERMISSION_QUERY, ...).
 */
export const requiresRowAccess = (permissions: DataSourceGrantPermission[]): boolean =>
  permissions.includes('query');

export const toRlsPolicyId = (value: RowAccessValue): string | null => {
  if (value === ROW_ACCESS_UNSET) {
    throw new Error('Row access must be chosen before a grant can be saved');
  }
  return value === ROW_ACCESS_ALL ? null : value;
};

export const fromRlsPolicyId = (policyId?: string | null): RowAccessValue =>
  policyId ? policyId : ROW_ACCESS_ALL;

// Managers see every row by design (they set the rules), so only a query grant below Manage counts.
export const isBypassGrant = (grant: BypassCandidate): boolean =>
  requiresRowAccess(grant.permissions) && !grant.permissions.includes('manage') && !grant.rls_policy_id;

export const countBypassGrants = (grants: BypassCandidate[]): number =>
  grants.filter(isBypassGrant).length;

export const RowAccessSelect: React.FC<{
  value: RowAccessValue;
  onChange: (value: RowAccessValue) => void;
  policies: DataSourceRLSPolicy[];
  disabled?: boolean;
  style?: React.CSSProperties;
}> = ({ value, onChange, policies, disabled, style }) => {
  const t = useTranslations('data_source_detail');

  return (
    <AicserUi>
      <NativeSelect
        value={value}
        disabled={disabled}
        aria-label={t('row_access_choose')}
        className="min-w-[260px]"
        style={style}
        onChange={(event) => onChange(event.target.value)}
      >
        {value === ROW_ACCESS_UNSET ? (
          <NativeSelectOption value={ROW_ACCESS_UNSET} disabled>
            {t('row_access_choose')}
          </NativeSelectOption>
        ) : null}
        <NativeSelectOption value={ROW_ACCESS_ALL}>{t('row_access_all_rows')}</NativeSelectOption>
        {policies.map((policy) => (
          <NativeSelectOption key={policy.id} value={policy.id}>
            {policy.name}
          </NativeSelectOption>
        ))}
      </NativeSelect>
    </AicserUi>
  );
};

export default RowAccessSelect;

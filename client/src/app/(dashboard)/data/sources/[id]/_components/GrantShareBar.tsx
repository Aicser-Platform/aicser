'use client';

import React, { useMemo, useState } from 'react';
import { UserPlus, X } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import type {
  DataSourceAccessGrantRequest,
  DataSourceCLSPolicy,
  DataSourceGrantPermission,
  DataSourceRLSPolicy,
} from '@/api/dataSources';
import { useUpsertDataSourceAccessGrant } from '@/hooks/useDataSources';
import {
  decodeGranteeValue,
  encodeGranteeValue,
  useGranteeDirectory,
  type SupportedGranteeType,
} from '@/hooks/access/useGranteeOptions';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Spinner } from '@/components/aicser-ui/spinner';
import RowAccessSelect, {
  ROW_ACCESS_UNSET,
  ROW_ACCESS_ALL,
  requiresRowAccess,
  toRlsPolicyId,
  type RowAccessValue,
} from './RowAccessSelect';
import ColumnAccessSelect, {
  COLUMN_ACCESS_UNSET,
  COLUMN_ACCESS_ALL,
  requiresColumnAccess,
  toClsPolicyId,
  type ColumnAccessValue,
} from './ColumnAccessSelect';

export type AccessLevelKey = 'view' | 'explore' | 'edit' | 'manage' | 'custom';

export const ACCESS_LEVELS: Array<{ key: AccessLevelKey; permissions: DataSourceGrantPermission[] }> = [
  { key: 'view', permissions: ['view'] },
  { key: 'explore', permissions: ['view', 'query'] },
  // Edit = Databricks "Can edit" / Looker "Develop": changes the connection's descriptions, semantic model and
  // settings, but doesn't share it or decide who has access.
  { key: 'edit', permissions: ['view', 'query', 'edit'] },
  { key: 'manage', permissions: ['view', 'query', 'edit', 'manage', 'share'] },
  { key: 'custom', permissions: [] },
];

const sortedPermissionKey = (permissions: DataSourceGrantPermission[]): string =>
  [...permissions].sort().join('|');

/**
 * The inverse of ACCESS_LEVELS: given a grant's raw permissions, name the
 * level they add up to. Defined beside ACCESS_LEVELS so both directions stay
 * in sync — order-insensitive, since a grant's permissions array carries no
 * guaranteed order.
 */
export const accessLevelFor = (permissions: DataSourceGrantPermission[]): AccessLevelKey => {
  // Managing a connection includes everything else (the server treats manage as covering share too),
  // so an older grant saved without "share" is still Manage, not Custom.
  if (permissions.includes('manage')) return 'manage';
  const target = sortedPermissionKey(permissions);
  return (
    ACCESS_LEVELS.find((level) => level.key !== 'custom' && sortedPermissionKey(level.permissions) === target)
      ?.key ?? 'custom'
  );
};

export const buildGrantRequests = (
  selected: string[],
  permissions: DataSourceGrantPermission[],
  rowAccess: RowAccessValue,
  columnAccess?: ColumnAccessValue
): DataSourceAccessGrantRequest[] => {
  // Row access is meaningless without query; persist null rather than block.
  const policyId = requiresRowAccess(permissions) ? toRlsPolicyId(rowAccess) : null;
  const clsPolicyId =
    columnAccess === undefined
      ? undefined
      : requiresColumnAccess(permissions)
        ? toClsPolicyId(columnAccess)
        : null;
  return selected.map((value) => {
    const { type, id } = decodeGranteeValue(value);
    return {
      grantee_type: type,
      grantee_id: id,
      permissions,
      rls_policy_id: policyId,
      ...(columnAccess === undefined ? {} : { cls_policy_id: clsPolicyId }),
    };
  });
};

export const summarizeGrantResults = (
  results: PromiseSettledResult<unknown>[],
  labels: string[]
): { succeeded: string[]; failed: string[] } => {
  const succeeded: string[] = [];
  const failed: string[] = [];
  results.forEach((result, index) => {
    (result.status === 'fulfilled' ? succeeded : failed).push(labels[index]);
  });
  return { succeeded, failed };
};

const GROUP_ORDER: SupportedGranteeType[] = ['project', 'user', 'group'];

type GranteeSelectOption = {
  value: string;
  label: string;
  secondary?: string;
  group: string;
};

export const GrantShareBar: React.FC<{
  dataSourceId: string;
  organizationId: string | null;
  policies: DataSourceRLSPolicy[];
  columnPolicies?: DataSourceCLSPolicy[];
}> = ({ dataSourceId, organizationId, policies, columnPolicies = [] }) => {
  const t = useTranslations('data_source_detail');
  const [selected, setSelected] = useState<string[]>([]);
  const [level, setLevel] = useState<AccessLevelKey>('explore');
  const [query, setQuery] = useState('');
  // With no rules to choose from, every row and column is the only answer: preselect it. Once rules exist,
  // the admin picks deliberately for each grant.
  const rowDefault: RowAccessValue = policies.length ? ROW_ACCESS_UNSET : ROW_ACCESS_ALL;
  const columnDefault: ColumnAccessValue = columnPolicies.length ? COLUMN_ACCESS_UNSET : COLUMN_ACCESS_ALL;
  const [rowAccess, setRowAccess] = useState<RowAccessValue>(rowDefault);
  const [columnAccess, setColumnAccess] = useState<ColumnAccessValue>(columnDefault);
  const { optionsByType, flatOptions } = useGranteeDirectory({ organizationId, enabled: true });
  const upsertGrant = useUpsertDataSourceAccessGrant();

  const permissions = ACCESS_LEVELS.find((item) => item.key === level)?.permissions ?? ['view'];
  const needsRowAccess = requiresRowAccess(permissions);
  const needsColumnAccess = requiresColumnAccess(permissions);
  const blocked =
    (needsRowAccess && rowAccess === ROW_ACCESS_UNSET) ||
    (needsColumnAccess && columnAccess === COLUMN_ACCESS_UNSET);

  const groupedOptions: GranteeSelectOption[] = useMemo(
    () =>
      GROUP_ORDER.flatMap((type) => {
        const group = t(`share_group_${type}`);
        return optionsByType[type].map((option) => ({
          value: encodeGranteeValue(option.type, option.value),
          label: option.label,
          secondary: option.secondary,
          group,
        }));
      }),
    [optionsByType, t]
  );

  const shown = groupedOptions.filter((option) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${option.label} ${option.secondary ?? ''} ${option.group}`.toLowerCase().includes(q);
  });

  const labelFor = (value: string) =>
    flatOptions.find((option) => encodeGranteeValue(option.type, option.value) === value)?.label ?? value;

  const toggle = (value: string, checked: boolean) => {
    setSelected((current) => (checked ? [...current, value] : current.filter((item) => item !== value)));
  };

  const handleGrant = async () => {
    if (!selected.length || blocked) return;
    const requests = buildGrantRequests(selected, permissions, rowAccess, columnAccess);
    const results = await Promise.allSettled(
      requests.map((data) => upsertGrant.mutateAsync({ id: dataSourceId, data }))
    );
    const { succeeded, failed } = summarizeGrantResults(results, selected.map(labelFor));

    if (succeeded.length) message.success(t('data_source_access_grant_saved'));
    if (failed.length) message.error(t('grant_partial_failure', { names: failed.join(', ') }));

    // Keep the failures selected so they can be retried; clear what succeeded.
    setSelected(failed.length ? selected.filter((value) => failed.includes(labelFor(value))) : []);
    setRowAccess(rowDefault);
    setColumnAccess(columnDefault);
  };

  const summary = selected.length
    ? selected.map(labelFor).join(', ')
    : t('share_placeholder');

  return (
    <AicserUi>
      <Card className="mb-4">
        <CardContent>
          <div className="flex flex-wrap items-start gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button variant="outline" className="min-w-[360px] justify-start font-normal">
                  <span className="truncate">{summary}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent className="w-96" align="start">
                <Input
                  value={query}
                  placeholder={t('share_placeholder')}
                  onChange={(event) => setQuery(event.target.value)}
                  aria-label={t('share_placeholder')}
                />
                <div className="max-h-72 overflow-y-auto">
                  {selected.length ? (
                    <Button variant="ghost" size="icon-sm" aria-label={t('share_placeholder')} onClick={() => setSelected([])}>
                      <X />
                    </Button>
                  ) : null}
                  {shown.map((option, index) => {
                    const showGroup = index === 0 || shown[index - 1].group !== option.group;
                    return (
                      <div key={option.value}>
                        {showGroup ? <p className="mb-1 mt-2 text-xs font-medium text-muted-foreground">{option.group}</p> : null}
                        <label className="flex cursor-pointer items-start gap-2 py-1 text-sm">
                          <Checkbox
                            checked={selected.includes(option.value)}
                            onCheckedChange={(checked) => toggle(option.value, checked === true)}
                          />
                          <span>
                            <span className="block">{option.label}</span>
                            {option.secondary ? <span className="block text-xs text-muted-foreground">{option.secondary}</span> : null}
                          </span>
                        </label>
                      </div>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
            <Combobox
              className="min-w-[180px]"
              value={level}
              aria-label={t('data_source_access_access_level')}
              onChange={(next) => {
                setLevel(next as AccessLevelKey);
                setRowAccess(rowDefault);
                setColumnAccess(columnDefault);
              }}
              options={ACCESS_LEVELS.filter((item) => item.key !== 'custom').map((item) => ({
                value: item.key,
                label: t(`data_source_access_level_${item.key}`),
                description: t(`data_source_access_level_desc_${item.key}`),
              }))}
            />
            {needsRowAccess ? (
              <RowAccessSelect value={rowAccess} onChange={setRowAccess} policies={policies} />
            ) : null}
            {needsColumnAccess ? (
              <ColumnAccessSelect
                value={columnAccess}
                onChange={setColumnAccess}
                policies={columnPolicies}
              />
            ) : null}
            <Button disabled={!selected.length || blocked || upsertGrant.isPending} onClick={() => void handleGrant()}>
              {upsertGrant.isPending ? <Spinner /> : <UserPlus />}
              {t('share_submit')}
            </Button>
          </div>
        </CardContent>
      </Card>
    </AicserUi>
  );
};

export default GrantShareBar;

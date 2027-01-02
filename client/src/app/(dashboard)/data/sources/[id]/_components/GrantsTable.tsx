'use client';

import React, { useState } from 'react';
import { ChevronDown, Eye, Trash2, TriangleAlert } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import type {
  DataSourceAccessGrant,
  DataSourceCLSPolicy,
  DataSourceGrantPermission,
  DataSourceRLSPolicy,
} from '@/api/dataSources';
import {
  useRevokeDataSourceAccessGrant,
  useUpsertDataSourceAccessGrant,
} from '@/hooks/useDataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Combobox } from '@/components/aicser-ui/combobox';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import { ACCESS_LEVELS, accessLevelFor, type AccessLevelKey } from './GrantShareBar';
import AccessSentence from './AccessSentence';
import { grantEffect, EFFECT_TONE } from './grantEffect';
import EffectiveAccessDrawer from './EffectiveAccessDrawer';
import RowAccessSelect, {
  fromRlsPolicyId,
  requiresRowAccess,
  toRlsPolicyId,
  type RowAccessValue,
} from './RowAccessSelect';
import ColumnAccessSelect, {
  fromClsPolicyId,
  requiresColumnAccess,
  toClsPolicyId,
  type ColumnAccessValue,
} from './ColumnAccessSelect';
import { plainError } from '@/lib/ui/plainError';

const toneVariant = (color: string): 'default' | 'outline' | 'warning' | 'destructive' => {
  if (color === 'warning') return 'warning';
  if (color === 'red') return 'destructive';
  if (color === 'green') return 'default';
  return 'outline';
};

export const GrantsTable: React.FC<{
  dataSourceId: string;
  grants: DataSourceAccessGrant[];
  policies: DataSourceRLSPolicy[];
  columnPolicies: DataSourceCLSPolicy[];
  loading?: boolean;
  granteeLabel: (grant: DataSourceAccessGrant) => string;
}> = ({ dataSourceId, grants, policies, columnPolicies, loading, granteeLabel }) => {
  const t = useTranslations('data_source_detail');
  const upsertGrant = useUpsertDataSourceAccessGrant();
  const revokeGrant = useRevokeDataSourceAccessGrant();
  const [inspectedGrant, setInspectedGrant] = useState<DataSourceAccessGrant | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});

  const save = async (
    grant: DataSourceAccessGrant,
    permissions: DataSourceGrantPermission[],
    rowAccess: RowAccessValue,
    columnAccess: ColumnAccessValue
  ) => {
    try {
      await upsertGrant.mutateAsync({
        id: dataSourceId,
        data: {
          grantee_type: grant.grantee_type,
          grantee_id: grant.grantee_id,
          permissions,
          rls_policy_id: requiresRowAccess(permissions) ? toRlsPolicyId(rowAccess) : null,
          cls_policy_id: requiresColumnAccess(permissions) ? toClsPolicyId(columnAccess) : null,
        },
      });
      message.success(t('data_source_access_grant_saved'));
    } catch (error) {
      message.error(plainError(error, t('data_source_access_grant_save_failed')));
    }
  };

  return (
    <AicserUi>
      {loading ? (
        <Skeleton className="h-24 w-full" />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8" />
              <TableHead>{t('data_source_access_grantee')}</TableHead>
              <TableHead className="w-[200px]">{t('data_source_access_access_level')}</TableHead>
              <TableHead className="w-[300px]">{t('row_access_label')}</TableHead>
              <TableHead className="w-[300px]">{t('column_access_label')}</TableHead>
              <TableHead className="w-[190px] text-right" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {grants.map((grant) => {
              const level = accessLevelFor(grant.permissions);
              const customLabel = t('data_source_access_level_custom_with', {
                list: grant.permissions.map((permission) => t(`data_source_access_permission_${permission}`)).join(', '),
              });
              const effect = grantEffect(grant, policies);
              const columnPolicy = grant.cls_policy_id
                ? columnPolicies.find((item) => item.id === grant.cls_policy_id)
                : null;
              const open = Boolean(expanded[grant.id]);
              return (
                <React.Fragment key={grant.id}>
                  <TableRow>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-expanded={open}
                        onClick={() => setExpanded((prev) => ({ ...prev, [grant.id]: !prev[grant.id] }))}
                      >
                        <ChevronDown className={open ? 'rotate-180' : ''} />
                      </Button>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col">
                        <span>{granteeLabel(grant)}</span>
                        <Badge variant="outline">{t(`data_source_access_grantee_${grant.grantee_type}`)}</Badge>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Combobox
                        className="w-full"
                        value={level}
                        aria-label={t('data_source_access_access_level')}
                        onChange={(next) => {
                          const permissions = ACCESS_LEVELS.find((item) => item.key === (next as AccessLevelKey))?.permissions ?? ['view'];
                          void save(
                            grant,
                            permissions,
                            fromRlsPolicyId(grant.rls_policy_id),
                            fromClsPolicyId(grant.cls_policy_id)
                          );
                        }}
                        options={[
                          ...(level === 'custom'
                            ? [{ value: 'custom', label: customLabel, disabled: true }]
                            : []),
                          ...ACCESS_LEVELS.filter((item) => item.key !== 'custom').map((item) => ({
                            value: item.key,
                            label: t(`data_source_access_level_${item.key}`),
                            description: t(`data_source_access_level_desc_${item.key}`),
                          })),
                        ]}
                      />
                    </TableCell>
                    <TableCell>
                      {requiresRowAccess(grant.permissions) ? (
                        <div className="flex flex-col gap-1">
                          <RowAccessSelect
                            value={fromRlsPolicyId(grant.rls_policy_id)}
                            policies={policies}
                            style={{ width: '100%' }}
                            onChange={(next) => void save(grant, grant.permissions, next, fromClsPolicyId(grant.cls_policy_id))}
                          />
                          {grant.overridden_by?.length ? (
                            // Grants combine to the most permissive: another grant gives these people every row.
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <span className="inline-flex cursor-default self-start">
                                  <Badge variant="warning"><TriangleAlert aria-hidden />{t('row_filter_overridden')}</Badge>
                                </span>
                              </TooltipTrigger>
                              <TooltipContent className="max-w-xs">
                                {t('row_filter_overridden_hint', {
                                  grants: grant.overridden_by.map((id) => {
                                    const other = grants.find((g) => g.id === id);
                                    return other ? granteeLabel(other) : id;
                                  }).join(', '),
                                })}
                              </TooltipContent>
                            </Tooltip>
                          ) : null}
                        </div>
                      ) : (
                        <Badge variant="outline">{t('row_access_not_applicable')}</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {requiresColumnAccess(grant.permissions) ? (
                        <ColumnAccessSelect
                          value={fromClsPolicyId(grant.cls_policy_id)}
                          policies={columnPolicies}
                          style={{ width: '100%' }}
                          onChange={(next) => void save(grant, grant.permissions, fromRlsPolicyId(grant.rls_policy_id), next)}
                        />
                      ) : (
                        <Badge variant="outline">{t('column_access_not_applicable')}</Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center justify-end gap-1">
                        <Button size="sm" variant="outline" onClick={() => setInspectedGrant(grant)}>
                          <Eye />
                          {t('effective_access_view_button')}
                        </Button>
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <span>
                              <ConfirmButton
                                variant="ghost"
                                size="icon-sm"
                                aria-label={t('data_source_access_revoke')}
                                confirmation={{ title: t('data_source_access_revoke_title'), danger: true }}
                                onConfirm={() => {
                                  void (async () => {
                                    try {
                                      await revokeGrant.mutateAsync({ id: dataSourceId, grantId: grant.id });
                                      message.success(t('data_source_access_grant_revoked'));
                                    } catch (error) {
                                      message.error(
                                        plainError(error, t('data_source_access_grant_revoke_failed'))
                                      );
                                    }
                                  })();
                                }}
                              >
                                <Trash2 />
                              </ConfirmButton>
                            </span>
                          </TooltipTrigger>
                          <TooltipContent>{t('data_source_access_revoke')}</TooltipContent>
                        </Tooltip>
                      </div>
                    </TableCell>
                  </TableRow>
                  {open ? (
                    <TableRow>
                      <TableCell colSpan={6}>
                        <div className="flex flex-col gap-1.5 py-1">
                          <span className="inline-flex items-center gap-2">
                            <Badge variant={toneVariant(EFFECT_TONE[effect.kind].color)}>{t(EFFECT_TONE[effect.kind].key)}</Badge>
                            {effect.policyName ? <span className="text-muted-foreground">{effect.policyName}</span> : null}
                          </span>
                          {effect.kind === 'all_rows' ? (
                            <p className="m-0 text-[13px] text-amber-700 dark:text-amber-300">{t('effect_all_rows_detail')}</p>
                          ) : null}
                          {effect.kind === 'denies_all' ? (
                            <p className="m-0 text-[13px] text-destructive">{t('effect_deny_all_detail')}</p>
                          ) : null}
                          {effect.rules.map((rule) => (
                            <AccessSentence key={rule.id} rule={rule} />
                          ))}
                          {requiresColumnAccess(grant.permissions) ? (
                            <span className="inline-flex flex-wrap gap-1">
                              {columnPolicy ? (
                                columnPolicy.rules.map((rule) => (
                                  <Badge key={rule.id} variant={rule.action === 'deny' ? 'destructive' : 'secondary'}>
                                    {rule.action === 'deny'
                                      ? t('column_rule_summary_deny', { column: `${rule.table_name}.${rule.column_name}` })
                                      : t('column_rule_summary_mask', {
                                          column: `${rule.table_name}.${rule.column_name}`,
                                          strategy: t(`column_rule_strategy_${rule.mask_strategy ?? 'fixed'}`),
                                        })}
                                  </Badge>
                                ))
                              ) : (
                                <Badge variant="warning">{t('column_access_all_columns')}</Badge>
                              )}
                            </span>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ) : null}
                </React.Fragment>
              );
            })}
          </TableBody>
        </Table>
      )}
      <EffectiveAccessDrawer
        open={Boolean(inspectedGrant)}
        onClose={() => setInspectedGrant(null)}
        dataSourceId={dataSourceId}
        grant={inspectedGrant}
        policies={policies}
        columnPolicies={columnPolicies}
        granteeLabel={inspectedGrant ? granteeLabel(inspectedGrant) : ''}
      />
    </AicserUi>
  );
};

export default GrantsTable;

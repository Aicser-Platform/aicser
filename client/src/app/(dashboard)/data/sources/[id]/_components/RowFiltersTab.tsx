'use client';

import React from 'react';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { DataSourceAccessGrant, DataSourceRLSPolicy } from '@/api/dataSources';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import {
  useDataSourceAccessGrants,
  useDataSourceRLSPolicies,
  useDeleteDataSourceRLSPolicy,
} from '@/hooks/useDataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Empty } from '@/components/aicser-ui/empty';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import AccessSentence from './AccessSentence';
import { plainError } from '@/lib/ui/plainError';

export const countGrantsUsingPolicy = (grants: DataSourceAccessGrant[], policyId: string): number =>
  grants.filter((grant) => grant.rls_policy_id === policyId).length;

export const RowFiltersTab: React.FC<{ dataSourceId: string; active: boolean }> = ({ dataSourceId, active }) => {
  const t = useTranslations('data_source_detail');
  const router = useRouter();
  const { policies, isLoading } = useDataSourceRLSPolicies(dataSourceId, active);
  const { grants } = useDataSourceAccessGrants(dataSourceId, active);
  const deletePolicy = useDeleteDataSourceRLSPolicy();

  if (!isEnterpriseEdition) {
    return (
      <AicserUi>
        <Empty title={t('data_source_access_ee_only')} />
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className="mb-4">
        <Button onClick={() => router.push(`/data/sources/${dataSourceId}/row-filters/new`)}>
          <Plus />
          {t('policy_new')}
        </Button>
      </div>

      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : policies.length === 0 ? (
        <Empty description={t('row_rules_empty')} />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('data_source_rls_policy_name')}</TableHead>
              <TableHead className="w-40">{t('data_source_access_grants_tab')}</TableHead>
              <TableHead className="w-24" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {policies.map((policy: DataSourceRLSPolicy) => (
              <TableRow key={policy.id}>
                <TableCell>
                  <div className="flex flex-col gap-0.5">
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <span className="font-medium">{policy.name}</span>
                      <Badge variant={policy.enabled ? 'default' : 'outline'}>{t('policy_active')}</Badge>
                      {policy.default_deny ? <Badge variant="destructive">{t('data_source_rls_default_deny')}</Badge> : null}
                    </span>
                    {policy.rules.map((rule) => (
                      <AccessSentence key={rule.id} rule={rule} />
                    ))}
                  </div>
                </TableCell>
                <TableCell>{t('policy_used_by', { count: countGrantsUsingPolicy(grants, policy.id) })}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('policy_new')}
                      onClick={() => router.push(`/data/sources/${dataSourceId}/row-filters/${policy.id}`)}
                    >
                      <Pencil />
                    </Button>
                    <ConfirmButton
                      variant="ghost"
                      size="icon-sm"
                      aria-label={t('policy_delete_confirm', { count: countGrantsUsingPolicy(grants, policy.id) })}
                      confirmation={{
                        title: t('policy_delete_confirm', { count: countGrantsUsingPolicy(grants, policy.id) }),
                        danger: true,
                      }}
                      onConfirm={() => {
                        void (async () => {
                          try {
                            await deletePolicy.mutateAsync({ id: dataSourceId, policyId: policy.id });
                            message.success(t('data_source_rls_policy_deleted'));
                          } catch (error) {
                            message.error(
                              plainError(error, t('data_source_rls_policy_delete_failed'))
                            );
                          }
                        })();
                      }}
                    >
                      <Trash2 />
                    </ConfirmButton>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </AicserUi>
  );
};

export default RowFiltersTab;

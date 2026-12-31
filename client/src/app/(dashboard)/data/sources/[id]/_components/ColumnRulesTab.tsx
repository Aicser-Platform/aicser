'use client';

import React from 'react';
import { Pencil, Plus, ScanSearch, Trash2 } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { DataSourceAccessGrant, DataSourceCLSPolicy } from '@/api/dataSources';
import { isEnterpriseEdition } from '@/hooks/dataSourceKeys';
import {
  useDataSourceAccessGrants,
  useDataSourceCLSPolicies,
  useDeleteDataSourceCLSPolicy,
  useSuggestDataSourceCLSPolicy,
} from '@/hooks/useDataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { ConfirmButton } from '@/components/aicser-ui/confirm';
import { Empty } from '@/components/aicser-ui/empty';
import { Skeleton } from '@/components/aicser-ui/skeleton';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/aicser-ui/table';
import { CLS_DRAFT_SESSION_PREFIX } from './policy/columnPolicyForm';
import { plainError } from '@/lib/ui/plainError';

export const countGrantsUsingColumnPolicy = (grants: DataSourceAccessGrant[], policyId: string): number =>
  grants.filter((grant) => grant.cls_policy_id === policyId).length;

const describeRule = (policy: DataSourceCLSPolicy, t: ReturnType<typeof useTranslations>) =>
  policy.rules.map((rule) => {
    const qualified = `${rule.table_name}.${rule.column_name}`;
    if (rule.action === 'deny') {
      return (
        <Badge key={rule.id} variant="destructive">
          {t('column_rule_summary_deny', { column: qualified })}
        </Badge>
      );
    }
    return (
      <Badge key={rule.id} variant="secondary">
        {t('column_rule_summary_mask', {
          column: qualified,
          strategy: t(`column_rule_strategy_${rule.mask_strategy ?? 'fixed'}`),
        })}
      </Badge>
    );
  });

export const ColumnRulesTab: React.FC<{ dataSourceId: string; active: boolean }> = ({ dataSourceId, active }) => {
  const t = useTranslations('data_source_detail');
  const router = useRouter();
  const { policies, isLoading } = useDataSourceCLSPolicies(dataSourceId, active);
  const { grants } = useDataSourceAccessGrants(dataSourceId, active);
  const deletePolicy = useDeleteDataSourceCLSPolicy();
  const suggestPolicy = useSuggestDataSourceCLSPolicy();

  if (!isEnterpriseEdition) {
    return (
      <AicserUi>
        <Empty title={t('data_source_access_ee_only')} />
      </AicserUi>
    );
  }

  const handleSuggest = async () => {
    try {
      const draft = await suggestPolicy.mutateAsync({ id: dataSourceId });
      if (!draft.rules.length) {
        message.info(t('column_policy_suggest_empty'));
        return;
      }
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(
          `${CLS_DRAFT_SESSION_PREFIX}${dataSourceId}`,
          JSON.stringify({ rules: draft.rules })
        );
      }
      router.push(`/data/sources/${dataSourceId}/column-rules/new`);
    } catch (error) {
      message.error(plainError(error, t('column_policy_suggest_failed')));
    }
  };

  return (
    <AicserUi>
      <div className="mb-4 flex flex-wrap gap-2">
        <Button onClick={() => router.push(`/data/sources/${dataSourceId}/column-rules/new`)}>
          <Plus />
          {t('column_policy_new')}
        </Button>
        <Button variant="outline" disabled={suggestPolicy.isPending} onClick={() => void handleSuggest()}>
          {suggestPolicy.isPending ? <Spinner /> : <ScanSearch />}
          {t('column_policy_scan')}
        </Button>
      </div>

      {isLoading ? (
        <Skeleton className="h-24 w-full" />
      ) : policies.length === 0 ? (
        <Empty description={t('column_rules_empty')} />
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
            {policies.map((policy) => (
              <TableRow key={policy.id}>
                <TableCell>
                  <div className="flex flex-col gap-1">
                    <span className="inline-flex flex-wrap items-center gap-1">
                      <span className="font-medium">{policy.name}</span>
                      <Badge variant={policy.enabled ? 'default' : 'outline'}>{t('policy_active')}</Badge>
                    </span>
                    <span className="inline-flex flex-wrap gap-1">{describeRule(policy, t)}</span>
                  </div>
                </TableCell>
                <TableCell>{t('policy_used_by', { count: countGrantsUsingColumnPolicy(grants, policy.id) })}</TableCell>
                <TableCell>
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => router.push(`/data/sources/${dataSourceId}/column-rules/${policy.id}`)}
                    >
                      <Pencil />
                    </Button>
                    <ConfirmButton
                      variant="ghost"
                      size="icon-sm"
                      confirmation={{
                        title: t('column_policy_delete_confirm', {
                          count: countGrantsUsingColumnPolicy(grants, policy.id),
                        }),
                        danger: true,
                      }}
                      onConfirm={() => {
                        void (async () => {
                          try {
                            await deletePolicy.mutateAsync({ id: dataSourceId, policyId: policy.id });
                            message.success(t('column_policy_deleted'));
                          } catch (error) {
                            message.error(plainError(error, t('column_policy_delete_failed')));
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

export default ColumnRulesTab;

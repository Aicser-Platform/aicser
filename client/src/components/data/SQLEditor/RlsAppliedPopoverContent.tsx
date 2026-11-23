'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import type { DataSourceRLSPolicy } from '@/api/dataSources';
import {
  useDataSourceAccessGrants,
  useDataSourceMyRowAccess,
  useDataSourceRLSPolicies,
  usePreviewDataSourceRLSPolicy,
} from '@/hooks/useDataSources';
import { useAuthStore } from '@/stores/useAuthStore';
import { useProjectStore } from '@/stores/useProjectStore';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Spinner } from '@/components/aicser-ui/spinner';

type PreviewEntry = { status: 'loading' | 'success' | 'failed'; predicate?: string | null };

/**
 * Content for the "Row filter applied" chip's popover in the SQL Editor.
 *
 * Two sources, two honesty levels:
 *
 * 1. PRIMARY — `useDataSourceMyRowAccess` (`GET .../my-row-access`), gated
 *    only on QUERY permission. It reports the CALLER'S OWN effective RLS
 *    policies, so when it resolves the wording can be definite ("Filtered
 *    by policy/policies: ..."). It 403s outside EE / for callers who
 *    somehow lack query access, in which case we fall through below.
 * 2. BACKSTOP — the pre-existing admin-gated inference. The client never
 *    sees which single grant the server actually resolved for a given
 *    query, so this names CANDIDATE policies: the ones referenced by
 *    grants that match the current user or the current project. Because
 *    it's an inference (and the preview endpoint it uses requires manage
 *    permission, so it can itself fail for a viewer/query-only user), its
 *    wording stays hedged ("One or more row filter policies applied: ...")
 *    — do not "upgrade" it to the confident wording used above.
 */
export const RlsAppliedPopoverContent: React.FC<{
  dataSourceId: string | null;
  open: boolean;
  columnsOmitted?: string[];
}> = ({ dataSourceId, open, columnsOmitted = [] }) => {
  const t = useTranslations('monaco_sql_editor');
  const { user: authUser } = useAuthStore();
  const { currentProjectId } = useProjectStore();
  const {
    myRowAccess,
    isLoading: myRowAccessLoading,
    error: myRowAccessError,
  } = useDataSourceMyRowAccess(dataSourceId, open);
  const { grants, isLoading: grantsLoading, error: grantsError } = useDataSourceAccessGrants(dataSourceId, open);
  const { policies, isLoading: policiesLoading, error: policiesError } = useDataSourceRLSPolicies(
    dataSourceId,
    open
  );
  const previewPolicy = usePreviewDataSourceRLSPolicy();
  const [previews, setPreviews] = useState<Record<string, PreviewEntry>>({});
  const fetchedRef = useRef<Set<string>>(new Set());

  const ownGrants = grants.filter(
    (grant) =>
      grant.rls_policy_id &&
      ((grant.grantee_type === 'user' && grant.grantee_id === authUser?.id) ||
        (grant.grantee_type === 'project' &&
          currentProjectId != null &&
          grant.grantee_id === String(currentProjectId)))
  );
  const relevantGrants = ownGrants.length > 0 ? ownGrants : grants.filter((grant) => grant.rls_policy_id);
  const policyIds = new Set(relevantGrants.map((grant) => grant.rls_policy_id));
  const candidates: DataSourceRLSPolicy[] = policies.filter((policy) => policyIds.has(policy.id));

  const myRowAccessSettled = !(open && myRowAccessLoading);
  const primaryAlreadyUsable =
    myRowAccessSettled &&
    !myRowAccessError &&
    Boolean(myRowAccess) &&
    (myRowAccess!.unrestricted || (myRowAccess?.policies.length ?? 0) > 0);

  useEffect(() => {
    // Skip the admin-gated preview lookups once the caller-scoped primary
    // source already answered — no need to hit manage-only endpoints that
    // a query-only user can't reach anyway.
    if (!open || !dataSourceId || candidates.length === 0 || primaryAlreadyUsable) return;
    const pending = candidates.filter((policy) => !fetchedRef.current.has(policy.id));
    if (pending.length === 0) return;
    pending.forEach((policy) => fetchedRef.current.add(policy.id));
    setPreviews((prev) => {
      const next = { ...prev };
      pending.forEach((policy) => {
        next[policy.id] = { status: 'loading' };
      });
      return next;
    });
    pending.forEach((policy) => {
      previewPolicy
        .mutateAsync({ id: dataSourceId, data: { rules: policy.rules, default_deny: policy.default_deny } })
        .then((res) => {
          setPreviews((prev) => ({ ...prev, [policy.id]: { status: 'success', predicate: res.predicate ?? null } }));
        })
        .catch(() => {
          setPreviews((prev) => ({ ...prev, [policy.id]: { status: 'failed' } }));
        });
    });
    // previewPolicy is a stable mutation object; excluding it avoids a re-fire loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, dataSourceId, candidates, primaryAlreadyUsable]);

  const myPolicies = myRowAccess?.policies ?? [];
  const uniqueDeniedColumns = Array.from(
    new Set([...(myRowAccess?.columns?.denied ?? []), ...columnsOmitted])
  );
  const maskedColumns = myRowAccess?.columns?.masked ?? [];
  // Primary settles quickly (single query, capped retries on 4xx — see the
  // hook), so waiting for it never leaves the popover spinning forever; once
  // it settles we either use it (usable) or fall through to the backstop.
  const primaryLoading = open && myRowAccessLoading;
  const primaryUsable = primaryAlreadyUsable;

  const adminLoading = open && (grantsLoading || policiesLoading);
  const adminUnavailable = Boolean(grantsError || policiesError) || (!adminLoading && candidates.length === 0);

  return (
    <AicserUi>
      <div className="max-w-80 text-xs">
        <p className="mb-2 text-muted-foreground">{t('rls_applied_explainer')}</p>
        {primaryLoading ? (
          <Spinner />
        ) : primaryUsable ? (
          myRowAccess!.unrestricted ? (
            <p className="m-0 text-muted-foreground">{t('rls_applied_my_unrestricted')}</p>
          ) : (
            <div className="flex flex-col gap-2">
              <p className="m-0">
                {myPolicies.length === 1
                  ? t('rls_applied_single_policy', { name: myPolicies[0].name })
                  : t('rls_applied_my_multiple_policies', {
                      names: myPolicies.map((policy) => policy.name).join(', '),
                    })}
              </p>
              {myPolicies.map((policy) => (
                <div key={policy.id}>
                  <p className="m-0 font-semibold">{policy.name}</p>
                  {policy.predicates.length === 0 ? (
                    <p className="m-0 text-muted-foreground">{t('rls_applied_predicate_unavailable')}</p>
                  ) : (
                    policy.predicates.map((predicate) => (
                      <div key={`${policy.id}-${predicate.table}`}>
                        <p className="m-0 text-[11px] text-muted-foreground">{predicate.table}</p>
                        <code className="break-all font-mono text-[11px]">{predicate.sql}</code>
                      </div>
                    ))
                  )}
                </div>
              ))}
            </div>
          )
        ) : adminLoading ? (
          <Spinner />
        ) : adminUnavailable ? (
          <p className="m-0 text-muted-foreground">{t('rls_applied_unavailable')}</p>
        ) : (
          <div className="flex flex-col gap-2">
            <p className="m-0">
              {candidates.length === 1
                ? t('rls_applied_single_policy', { name: candidates[0].name })
                : t('rls_applied_multiple_policies', { names: candidates.map((policy) => policy.name).join(', ') })}
            </p>
            {candidates.map((policy) => {
              const preview = previews[policy.id];
              return (
                <div key={policy.id}>
                  <p className="m-0 font-semibold">{policy.name}</p>
                  {!preview || preview.status === 'loading' ? (
                    <Spinner />
                  ) : preview.status === 'failed' || !preview.predicate ? (
                    <p className="m-0 text-muted-foreground">{t('rls_applied_predicate_unavailable')}</p>
                  ) : (
                    <code className="break-all font-mono text-[11px]">{preview.predicate}</code>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {uniqueDeniedColumns.length > 0 || maskedColumns.length > 0 ? (
          <div className="mt-2.5 flex flex-col gap-1.5">
            <p className="m-0 font-semibold">{t('column_filters_applied')}</p>
            {uniqueDeniedColumns.length > 0 ? (
              <div>
                <p className="m-0 text-muted-foreground">{t('column_filters_omitted')}</p>
                <code className="break-all font-mono text-[11px]">{uniqueDeniedColumns.join(', ')}</code>
              </div>
            ) : null}
            {maskedColumns.length > 0 ? (
              <div>
                <p className="m-0 text-muted-foreground">{t('column_filters_masked')}</p>
                <code className="break-all font-mono text-[11px]">
                  {maskedColumns.map((item) => `${item.column}${item.strategy ? ` (${item.strategy})` : ''}`).join(', ')}
                </code>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </AicserUi>
  );
};

export default RlsAppliedPopoverContent;

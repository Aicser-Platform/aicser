'use client';

import React, { useEffect, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { DataSourceAccessGrant, DataSourceCLSPolicy, DataSourceRLSPolicy } from '@/api/dataSources';
import { usePreviewDataSourceRLSPolicy } from '@/hooks/useDataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '@/components/aicser-ui/accordion';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/aicser-ui/sheet';
import { Spinner } from '@/components/aicser-ui/spinner';
import { accessLevelFor, type AccessLevelKey } from './GrantShareBar';
import AccessSentence from './AccessSentence';
import { grantEffect, EFFECT_TONE } from './grantEffect';

type PreviewState = {
  status: 'idle' | 'loading' | 'success' | 'failed';
  predicate?: string | null;
  effect?: string;
  unresolved: string[];
  masked: boolean;
};

const EMPTY_PREVIEW: PreviewState = { status: 'idle', unresolved: [], masked: false };

const effectVariant = (effect?: string): 'destructive' | 'default' | 'warning' =>
  effect === 'deny_all' ? 'destructive' : effect === 'filtered' ? 'default' : 'warning';

const toneVariant = (color: string): 'default' | 'outline' | 'warning' | 'destructive' => {
  if (color === 'warning') return 'warning';
  if (color === 'red') return 'destructive';
  if (color === 'green') return 'default';
  return 'outline';
};

const LEVEL_DESCRIPTION_KEY: Record<AccessLevelKey, string> = {
  view: 'effective_access_level_view_desc',
  explore: 'effective_access_level_explore_desc',
  edit: 'effective_access_level_edit_desc',
  manage: 'effective_access_level_manage_desc',
  custom: 'effective_access_level_custom_desc',
};

/**
 * "What does this grant actually let them do?" for one grantee, in plain
 * language — the level they hold, the rows they see, the rules behind that,
 * and (where it can be resolved) the compiled SQL predicate.
 *
 * `grantee_type === 'org_role' | 'project_role' | 'group'` has no single
 * user or project to simulate, so the compiled predicate can't be resolved
 * for it — we say so explicitly rather than show an empty predicate, which
 * would read as "no filter applied" and is exactly the misunderstanding
 * this drawer exists to prevent.
 */
export const EffectiveAccessDrawer: React.FC<{
  open: boolean;
  onClose: () => void;
  dataSourceId: string;
  grant: DataSourceAccessGrant | null;
  policies: DataSourceRLSPolicy[];
  columnPolicies?: DataSourceCLSPolicy[];
  granteeLabel: string;
}> = ({ open, onClose, dataSourceId, grant, policies, columnPolicies = [], granteeLabel }) => {
  const t = useTranslations('data_source_detail');
  const previewPolicy = usePreviewDataSourceRLSPolicy();
  const [preview, setPreview] = useState<PreviewState>(EMPTY_PREVIEW);

  const effect = grant ? grantEffect(grant, policies) : null;
  const policy = grant?.rls_policy_id ? policies.find((item) => item.id === grant.rls_policy_id) : undefined;
  const columnPolicy = grant?.cls_policy_id
    ? columnPolicies.find((item) => item.id === grant.cls_policy_id)
    : undefined;
  const canSimulate = grant?.grantee_type === 'project' || grant?.grantee_type === 'user';

  useEffect(() => {
    if (!open || !grant || !policy || effect?.kind !== 'filtered' || !canSimulate) {
      setPreview(EMPTY_PREVIEW);
      return undefined;
    }

    let cancelled = false;
    setPreview({ ...EMPTY_PREVIEW, status: 'loading' });

    (async () => {
      try {
        const response = await previewPolicy.mutateAsync({
          id: dataSourceId,
          data: {
            rules: policy.rules,
            default_deny: policy.default_deny,
            simulate_project_id: grant.grantee_type === 'project' ? grant.grantee_id : null,
            simulate_user_id: grant.grantee_type === 'user' ? grant.grantee_id : null,
          },
        });
        if (cancelled) return;
        setPreview({
          status: 'success',
          predicate: response.predicate,
          effect: response.effect,
          unresolved: response.unresolved ?? [],
          masked: Boolean(response.masked),
        });
      } catch {
        if (!cancelled) setPreview({ ...EMPTY_PREVIEW, status: 'failed' });
      }
    })();

    return () => {
      cancelled = true;
    };
    // previewPolicy is a stable mutation object; excluding it avoids a re-fire loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, grant?.id, policy?.id, effect?.kind, canSimulate, dataSourceId]);

  return (
    <Sheet open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <SheetContent className="w-[480px] sm:max-w-[480px] data-[side=right]:sm:max-w-[480px]">
        <SheetHeader>
          <SheetTitle>{t('effective_access_title')}</SheetTitle>
        </SheetHeader>
        {grant && effect ? (
          <AicserUi>
            <div className="flex flex-col gap-5 overflow-y-auto px-4 pb-4">
              <div>
                <p className="m-0 text-xs text-muted-foreground">{t('effective_access_grantee_label')}</p>
                <span className="inline-flex items-center gap-2">
                  <span className="font-semibold">{granteeLabel}</span>
                  <Badge variant="outline">{t(`data_source_access_grantee_${grant.grantee_type}`)}</Badge>
                </span>
              </div>
              <div>
                <p className="m-0 text-xs text-muted-foreground">{t('effective_access_level_label')}</p>
                <div className="mt-1">
                  {levelOf(grant) === 'custom' ? (
                    <span className="inline-flex flex-wrap gap-1">
                      {grant.permissions.map((permission) => (
                        <Badge key={permission} variant="outline">{t(`data_source_access_permission_${permission}`)}</Badge>
                      ))}
                    </span>
                  ) : (
                    <Badge>{t(`data_source_access_level_${levelOf(grant)}`)}</Badge>
                  )}
                </div>
                <p className="m-0 text-[13px] text-muted-foreground">{t(LEVEL_DESCRIPTION_KEY[levelOf(grant)])}</p>
              </div>
              <div>
                <p className="m-0 text-xs text-muted-foreground">{t('effective_access_rows_label')}</p>
                <div className="mt-1 flex flex-wrap items-start gap-2">
                  <Badge variant={toneVariant(EFFECT_TONE[effect.kind].color)}>{t(EFFECT_TONE[effect.kind].key)}</Badge>
                  {effect.kind === 'filtered' && policy ? <span className="font-semibold">{policy.name}</span> : null}
                  {effect.kind === 'all_rows' ? (
                    <Badge variant="warning"><TriangleAlert aria-hidden />{t('row_access_all_rows')}</Badge>
                  ) : null}
                </div>
                {effect.kind === 'metadata_only' ? <p className="m-0 text-[13px] text-muted-foreground">{t('row_access_not_applicable')}</p> : null}
                {effect.kind === 'all_rows' ? <p className="m-0 text-[13px] text-amber-700 dark:text-amber-300">{t('effect_all_rows_detail')}</p> : null}
                {effect.kind === 'denies_all' ? <p className="m-0 text-[13px] text-destructive">{t('effect_deny_all_detail')}</p> : null}
              </div>
              {effect.rules.length > 0 ? (
                <div>
                  <p className="m-0 text-xs text-muted-foreground">{t('effective_access_rules_label')}</p>
                  <div className="mt-1 flex flex-col gap-1.5">
                    {effect.rules.map((rule) => (
                      <AccessSentence key={rule.id} rule={rule} tone="normal" />
                    ))}
                  </div>
                </div>
              ) : null}
              {grant.permissions.includes('query') ? (
                <div>
                  <p className="m-0 text-xs text-muted-foreground">{t('effective_access_columns_label')}</p>
                  <div className="mt-1">
                    {columnPolicy ? (
                      <span className="inline-flex flex-wrap gap-1">
                        {columnPolicy.rules.map((rule) => (
                          <Badge key={rule.id} variant={rule.action === 'deny' ? 'destructive' : 'secondary'}>
                            {rule.action === 'deny'
                              ? t('column_rule_summary_deny', { column: `${rule.table_name}.${rule.column_name}` })
                              : t('column_rule_summary_mask', {
                                  column: `${rule.table_name}.${rule.column_name}`,
                                  strategy: t(`column_rule_strategy_${rule.mask_strategy ?? 'fixed'}`),
                                })}
                          </Badge>
                        ))}
                      </span>
                    ) : (
                      <Badge variant="warning">{t('column_access_all_columns')}</Badge>
                    )}
                  </div>
                </div>
              ) : null}
              {effect.kind === 'filtered' ? (
                <div>
                  {!canSimulate ? (
                    <Alert variant="warning" title={t('effective_access_role_grantee_warning')} />
                  ) : (
                    <Accordion type="single" collapsible defaultValue="predicate">
                      <AccordionItem value="predicate">
                        <AccordionTrigger>
                          <span className="text-[13px] font-medium">{t('data_source_rls_preview_predicate')}</span>
                        </AccordionTrigger>
                        <AccordionContent>
                          {preview.status === 'loading' ? (
                            <Spinner />
                          ) : preview.status === 'failed' ? (
                            <p className="m-0 text-[13px] text-amber-700 dark:text-amber-300">{t('preview_unavailable')}</p>
                          ) : (
                            <div className="flex flex-col gap-2">
                              {preview.masked ? <Alert variant="info" title={t('preview_masked')} /> : null}
                              {preview.unresolved.map((path) => (
                                <Alert key={path} variant="warning" title={t('preview_unresolved', { path })} />
                              ))}
                              {preview.effect ? <Badge variant={effectVariant(preview.effect)}>{t(`effect_${preview.effect}`)}</Badge> : null}
                              {preview.predicate ? (
                                <code className="break-all font-mono text-xs">{preview.predicate}</code>
                              ) : (
                                <p className="m-0 text-[13px] text-muted-foreground">{t('data_source_rls_preview_empty')}</p>
                              )}
                            </div>
                          )}
                        </AccordionContent>
                      </AccordionItem>
                    </Accordion>
                  )}
                </div>
              ) : null}
            </div>
          </AicserUi>
        ) : null}
      </SheetContent>
    </Sheet>
  );
};

function levelOf(grant: DataSourceAccessGrant): AccessLevelKey {
  return accessLevelFor(grant.permissions);
}

export default EffectiveAccessDrawer;

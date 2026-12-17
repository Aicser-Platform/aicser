'use client';

import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { attributePathFor } from '../ruleSentence';
import { buildRulePayload, type RuleFormValue } from './policyFormRules';
import {
  useDataSourceRLSProjectAttributes,
  usePreviewDataSourceRLSPolicy,
  useUpdateDataSourceRLSProjectAttribute,
} from '@/hooks/useDataSources';
import { useGranteeDirectory } from '@/hooks/access/useGranteeOptions';
import { useOrganizationStore } from '@/stores/useOrganizationStore';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';

type PreviewState = {
  predicate?: string | null;
  effect?: string;
  unresolved: string[];
  masked: boolean;
  failed: boolean;
};

const EMPTY_PREVIEW: PreviewState = { unresolved: [], masked: false, failed: false };

const effectVariant = (effect?: string): 'destructive' | 'default' | 'warning' =>
  effect === 'deny_all' ? 'destructive' : effect === 'filtered' ? 'default' : 'warning';

/**
 * "Preview as" project/user selectors plus the predicate the draft resolves
 * to for that context. `simulateProjectId`/`simulateUserId` are controlled by
 * the parent (PolicyEditorPage needs the project id to populate RuleCard's
 * attribute dropdowns) — everything else (the preview result, the attribute
 * edit draft) is scratch for exploring the draft and stays local.
 */
export const PreviewPanel: React.FC<{
  dataSourceId: string;
  rules: RuleFormValue[];
  defaultDeny: boolean;
  simulateProjectId: string | undefined;
  simulateUserId: string | undefined;
  onSimulateProjectIdChange: (projectId: string | undefined) => void;
  onSimulateUserIdChange: (userId: string | undefined) => void;
}> = ({
  dataSourceId,
  rules,
  defaultDeny,
  simulateProjectId,
  simulateUserId,
  onSimulateProjectIdChange,
  onSimulateUserIdChange,
}) => {
  const t = useTranslations('data_source_detail');
  const previewPolicy = usePreviewDataSourceRLSPolicy();
  const [preview, setPreview] = useState<PreviewState>(EMPTY_PREVIEW);
  const [attributeDraft, setAttributeDraft] = useState<Record<string, string>>({});
  const [attributeFocus, setAttributeFocus] = useState('');

  const currentOrganization = useOrganizationStore((state) => state.currentOrganization);
  const organizationId = currentOrganization?.id ? String(currentOrganization.id) : null;
  const { optionsByType } = useGranteeDirectory({ organizationId, enabled: true });
  const { attributes: projectAttributes } = useDataSourceRLSProjectAttributes(
    dataSourceId,
    simulateProjectId,
    true
  );
  const updateProjectAttribute = useUpdateDataSourceRLSProjectAttribute();

  // A fixed-value policy resolves on its own; only attribute rules need someone
  // to resolve against, so only those should ask for a preview context.
  const needsPreviewContext = rules.some((rule) => Boolean(attributePathFor(rule ?? {})));
  const hasPreviewContext = Boolean(simulateProjectId || simulateUserId) || !needsPreviewContext;

  // Debounced live preview — the predicate updates as the rules are built.
  const rulesKey = JSON.stringify(rules);
  useEffect(() => {
    if (!rules.length) {
      setPreview(EMPTY_PREVIEW);
      return undefined;
    }
    const timer = setTimeout(async () => {
      try {
        const response = await previewPolicy.mutateAsync({
          id: dataSourceId,
          data: {
            rules: rules.map(buildRulePayload),
            default_deny: Boolean(defaultDeny),
            simulate_project_id: simulateProjectId ?? null,
            simulate_user_id: simulateUserId ?? null,
          },
        });
        setPreview({
          predicate: response.predicate,
          effect: response.effect,
          unresolved: response.unresolved ?? [],
          masked: Boolean(response.masked),
          failed: false,
        });
      } catch {
        setPreview({ ...EMPTY_PREVIEW, failed: true });
      }
    }, 400);
    return () => clearTimeout(timer);
    // previewPolicy is a stable mutation object; excluding it avoids a re-fire loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataSourceId, defaultDeny, rulesKey, simulateProjectId, simulateUserId]);

  return (
    <AicserUi>
      <Card>
        <CardContent>
          <h3 className="mb-3 mt-0 text-sm font-medium">{t('data_source_rls_preview')}</h3>
          <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 px-3 py-2.5">
            <span className="text-[13px] font-semibold">{t('preview_as')}</span>
            <span className="inline-flex items-center gap-1">
              <Combobox
                className="min-w-[200px]"
                placeholder={t('data_source_rls_preview_project_placeholder')}
                value={simulateProjectId}
                onChange={(value) => onSimulateProjectIdChange(value || undefined)}
                options={optionsByType.project.map((option) => ({ value: option.value, label: option.label }))}
                aria-label={t('data_source_rls_preview_project_placeholder')}
              />
              {simulateProjectId ? (
                <Button variant="ghost" size="icon-sm" aria-label={t('data_source_rls_preview_project_placeholder')} onClick={() => onSimulateProjectIdChange(undefined)}>
                  <X />
                </Button>
              ) : null}
            </span>
            <span className="inline-flex items-center gap-1">
              <Combobox
                className="min-w-[200px]"
                placeholder={t('preview_as_user')}
                value={simulateUserId}
                onChange={(value) => onSimulateUserIdChange(value || undefined)}
                options={optionsByType.user.map((option) => ({ value: option.value, label: option.label }))}
                aria-label={t('preview_as_user')}
              />
              {simulateUserId ? (
                <Button variant="ghost" size="icon-sm" aria-label={t('preview_as_user')} onClick={() => onSimulateUserIdChange(undefined)}>
                  <X />
                </Button>
              ) : null}
            </span>
            {hasPreviewContext ? (
              <div className="ml-auto flex items-center gap-2.5">
                {preview.failed ? (
                  <span className="text-[13px] text-amber-700 dark:text-amber-300">{t('preview_unavailable')}</span>
                ) : preview.effect ? (
                  <>
                    <Badge variant={effectVariant(preview.effect)}>{t(`effect_${preview.effect}`)}</Badge>
                    {preview.predicate ? <code className="font-mono text-xs">{preview.predicate}</code> : null}
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          {preview.masked ? <Alert variant="info" className="mb-3" title={t('preview_masked')} /> : null}

          {!hasPreviewContext ? (
            <Empty description={t('preview_empty_state')} className="py-8" />
          ) : (
            <>
              {preview.unresolved.length ? (
                <div className="mb-3 flex flex-col gap-1">
                  {preview.unresolved.map((path) => (
                    <Alert key={path} variant="warning" title={t('preview_unresolved', { path })} />
                  ))}
                </div>
              ) : null}

              {simulateProjectId && projectAttributes.length > 0 ? (
                <Card className="mt-1">
                  <CardContent>
                    <p className="mb-2 font-medium">{t('project_attribute_values')}</p>
                    <div className="flex flex-col gap-2">
                      {projectAttributes.map((attribute) => (
                        <div key={attribute.key} className="flex w-full gap-2">
                          <Input
                            className={`w-[35%] ${attributeFocus === attribute.key ? 'border-amber-500' : ''}`}
                            value={attribute.key}
                            disabled
                          />
                          <Input
                            className="w-[45%]"
                            value={attributeDraft[attribute.key] ?? attribute.value_preview}
                            onChange={(event) =>
                              setAttributeDraft((draft) => ({ ...draft, [attribute.key]: event.target.value }))
                            }
                          />
                          <Button
                            variant="outline"
                            onClick={async () => {
                              try {
                                await updateProjectAttribute.mutateAsync({
                                  id: dataSourceId,
                                  projectId: simulateProjectId,
                                  key: attribute.key,
                                  value: (attributeDraft[attribute.key] ?? attribute.value_preview).trim(),
                                });
                                setAttributeFocus('');
                                message.success(t('data_source_rls_project_attribute_saved'));
                              } catch (error) {
                                message.error(
                                  error instanceof Error
                                    ? error.message
                                    : t('data_source_rls_project_attribute_save_failed')
                                );
                              }
                            }}
                          >
                            {t('data_source_rls_save_project_attribute')}
                          </Button>
                        </div>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              ) : null}
            </>
          )}
        </CardContent>
      </Card>
    </AicserUi>
  );
};

export default PreviewPanel;

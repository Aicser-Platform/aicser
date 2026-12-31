'use client';

import React, { useMemo, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import {
  useDataSourceRLSPolicies,
  useDataSourceRLSProjectAttributes,
  useDataSourceSchema,
} from '@/hooks/useDataSources';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Empty } from '@/components/aicser-ui/empty';
import { Spinner } from '@/components/aicser-ui/spinner';
import { PolicyForm } from './PolicyForm';
import { RuleCard } from './RuleCard';
import { PreviewPanel } from './PreviewPanel';
import { usePolicyForm } from './usePolicyForm';
import styles from './PolicyEditorPage.module.css';
import { dialog } from '@/lib/ui/dialog';
import { plainError } from '@/lib/ui/plainError';

const PolicyEditorFrame: React.FC<{
  children: React.ReactNode;
  footer?: React.ReactNode;
}> = ({ children, footer }) => (
  <div className={styles.root}>
    <div className={styles.scroller}>
      <div className={styles.content}>{children}</div>
    </div>
    {footer ? <div className={styles.footer}>{footer}</div> : null}
  </div>
);

/**
 * Full-page row-filter policy editor — replaces the old modal. Rules on the
 * left, a sticky simulate-as preview on the right, name/description/toggles
 * above both, save/cancel pinned to the bottom.
 *
 * `policyId` absent means "new policy"; present means "edit" — either way the
 * existing policy list cache (`useDataSourceRLSPolicies`) is reused to find
 * it rather than fetching a policy-by-id endpoint that doesn't exist.
 */
export const PolicyEditorPage: React.FC<{ dataSourceId: string; policyId?: string }> = ({
  dataSourceId,
  policyId,
}) => {
  const t = useTranslations('data_source_detail');
  const router = useRouter();

  const { policies, isLoading: policiesLoading } = useDataSourceRLSPolicies(dataSourceId, true);
  const policy = useMemo(
    () => (policyId ? policies.find((item) => item.id === policyId) ?? null : null),
    [policies, policyId]
  );

  const { schema } = useDataSourceSchema(dataSourceId);

  const { state, isDirty, isSaving, setField, updateRule, addRule, removeRule, save } = usePolicyForm({
    dataSourceId,
    policy,
  });

  // Lifted out of PreviewPanel: RuleCard's project-attribute dropdown needs
  // the simulated project id too, so the page has to own it rather than
  // letting the preview rail keep it as private state.
  const [simulateProjectId, setSimulateProjectId] = useState<string | undefined>();
  const [simulateUserId, setSimulateUserId] = useState<string | undefined>();

  const { attributes } = useDataSourceRLSProjectAttributes(dataSourceId, simulateProjectId);
  const projectAttributeKeys = useMemo(() => attributes.map((attribute) => attribute.key), [attributes]);

  const backHref = `/data/sources/${dataSourceId}?tab=access&access=row-filters`;
  const goBack = () => router.push(backHref);

  const handleCancel = () => {
    if (!isDirty) {
      goBack();
      return;
    }
    dialog.confirm({
      title: t('policy_editor_unsaved_title'),
      content: t('policy_editor_unsaved_content'),
      okText: t('policy_editor_discard'),
      cancelText: t('policy_editor_keep_editing'),
      okButtonProps: { danger: true },
      onOk: goBack,
    });
  };

  const handleSave = async () => {
    try {
      await save();
      message.success(policy ? t('data_source_rls_policy_updated') : t('data_source_rls_policy_created'));
      goBack();
    } catch (error) {
      message.error(plainError(error, t('data_source_rls_policy_save_failed')));
    }
  };

  if (policyId && policiesLoading) {
    return (
      <PolicyEditorFrame>
        <AicserUi>
          <div className={styles.loadingState}>
            <Spinner />
          </div>
        </AicserUi>
      </PolicyEditorFrame>
    );
  }

  if (policyId && !policy) {
    return (
      <PolicyEditorFrame>
        <AicserUi>
          <div className={styles.emptyState}>
            <Empty
              title={t('data_source_access_no_rls_policy')}
              action={
                <Button variant="outline" onClick={goBack}>
                  <ArrowLeft />
                  {t('policy_editor_cancel')}
                </Button>
              }
            />
          </div>
        </AicserUi>
      </PolicyEditorFrame>
    );
  }

  return (
    <PolicyEditorFrame
      footer={
        <AicserUi>
          <div className={styles.footerInner}>
            <div className="flex gap-2">
              <Button variant="outline" onClick={handleCancel}>{t('policy_editor_cancel')}</Button>
              <Button disabled={isSaving} onClick={() => void handleSave()}>
                {isSaving ? <Spinner /> : null}
                {t('policy_editor_save')}
              </Button>
            </div>
          </div>
        </AicserUi>
      }
    >
      <AicserUi>
        <header className={styles.header}>
          <h2 className={styles.title}>{policy ? policy.name : t('policy_new')}</h2>
          <p className={`${styles.description} text-muted-foreground`}>{t('data_source_access_rls_policy')}</p>
        </header>

        <div className={styles.body}>
          <PolicyForm state={state} setField={setField} />

          <div className={`${styles.editorGrid} grid grid-cols-1 gap-4 xl:grid-cols-12`}>
            <div className="xl:col-span-8">
              {state.rules.map((rule, index) => (
                <RuleCard
                  key={index}
                  index={index}
                  rule={rule}
                  schema={schema}
                  projectAttributeKeys={projectAttributeKeys}
                  canRemove={state.rules.length > 1}
                  onChange={(next) => updateRule(index, next)}
                  onRemove={() => removeRule(index)}
                />
              ))}
              <Button variant="outline" onClick={addRule}>
                <Plus />
                {t('data_source_rls_add_rule')}
              </Button>
            </div>
            <div className="xl:col-span-4">
              <div className={styles.previewRail}>
                <PreviewPanel
                  dataSourceId={dataSourceId}
                  rules={state.rules}
                  defaultDeny={state.defaultDeny}
                  simulateProjectId={simulateProjectId}
                  simulateUserId={simulateUserId}
                  onSimulateProjectIdChange={setSimulateProjectId}
                  onSimulateUserIdChange={setSimulateUserId}
                />
              </div>
            </div>
          </div>
        </div>
      </AicserUi>
    </PolicyEditorFrame>
  );
};

export default PolicyEditorPage;

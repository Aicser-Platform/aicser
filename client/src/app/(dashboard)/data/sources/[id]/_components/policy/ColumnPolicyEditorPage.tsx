'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Plus, Trash2 } from 'lucide-react';
import { notify as message } from '@/lib/ui/notify';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import type { DataSourceCLSPolicy, DataSourceCLSPolicyRequest, DataSourceCLSRuleRequest } from '@/api/dataSources';
import {
  useCreateDataSourceCLSPolicy,
  useDataSourceCLSPolicies,
  useDataSourceSchema,
  useUpdateDataSourceCLSPolicy,
} from '@/hooks/useDataSources';
import type { SchemaInfo } from '@/stores/useDataSourceStore';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox } from '@/components/aicser-ui/combobox';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';
import styles from './PolicyEditorPage.module.css';
import {
  CLS_ACTIONS,
  CLS_DRAFT_SESSION_PREFIX,
  CLS_MASK_STRATEGIES,
  EMPTY_COLUMN_RULE,
  buildColumnRulePayload,
  columnColumnOptionsFor,
  columnTableOptionsFor,
  seedColumnRule,
  type ColumnRuleFormValue,
} from './columnPolicyForm';
import { dialog } from '@/lib/ui/dialog';
import { plainError } from '@/lib/ui/plainError';

type ColumnPolicyFormState = {
  name: string;
  description: string;
  enabled: boolean;
  settings: Record<string, unknown>;
  rules: ColumnRuleFormValue[];
};

const seedState = (policy: DataSourceCLSPolicy | null): ColumnPolicyFormState => ({
  name: policy?.name ?? '',
  description: policy?.description ?? '',
  enabled: policy?.enabled ?? true,
  settings: policy?.settings ?? {},
  rules: policy?.rules?.length ? policy.rules.map(seedColumnRule) : [{ ...EMPTY_COLUMN_RULE }],
});

const sameState = (a: ColumnPolicyFormState, b: ColumnPolicyFormState) =>
  JSON.stringify(a) === JSON.stringify(b);

const ColumnPolicyEditorFrame: React.FC<{ children: React.ReactNode; footer?: React.ReactNode }> = ({
  children,
  footer,
}) => (
  <div className={styles.root}>
    <div className={styles.scroller}>
      <div className={styles.content}>{children}</div>
    </div>
    {footer ? <div className={styles.footer}>{footer}</div> : null}
  </div>
);

const ColumnRuleCard: React.FC<{
  index: number;
  rule: ColumnRuleFormValue;
  schema: SchemaInfo | null;
  canRemove: boolean;
  onChange: (rule: ColumnRuleFormValue) => void;
  onRemove: () => void;
}> = ({ index, rule, schema, canRemove, onChange, onRemove }) => {
  const t = useTranslations('data_source_detail');
  const tableOptions = columnTableOptionsFor(schema);
  const schemaAvailable = tableOptions.length > 0;
  const columnOptions = columnColumnOptionsFor(schema, rule.table_name);
  const action = rule.action ?? 'mask';
  const strategy = rule.mask_strategy ?? 'fixed';

  const set = <K extends keyof ColumnRuleFormValue>(key: K, value: ColumnRuleFormValue[K]) => {
    onChange({ ...rule, [key]: value });
  };

  return (
    <Card className="mb-2.5">
      <CardContent>
        <div className="mb-3 flex items-center justify-between">
          <span className="text-[13px] font-medium">{t('rule_n', { n: index + 1 })}</span>
          <Tooltip>
            <TooltipTrigger asChild>
              <span>
                <Button variant="ghost" size="icon-sm" disabled={!canRemove} onClick={onRemove}>
                  <Trash2 />
                </Button>
              </span>
            </TooltipTrigger>
            {canRemove ? null : <TooltipContent>{t('policy_editor_last_rule_hint')}</TooltipContent>}
          </Tooltip>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-12">
          <label className="flex flex-col gap-1 text-[13px] lg:col-span-3">
            {t('data_source_rls_table')}
            {schemaAvailable ? (
              <Combobox value={rule.table_name || undefined} onChange={(value) => set('table_name', value)} options={tableOptions} aria-label={t('data_source_rls_table')} />
            ) : (
              <Input placeholder={t('data_source_rls_table')} value={rule.table_name} onChange={(event) => set('table_name', event.target.value)} />
            )}
          </label>
          <label className="flex flex-col gap-1 text-[13px] lg:col-span-3">
            {t('data_source_rls_column')}
            {schemaAvailable ? (
              <Combobox value={rule.column_name || undefined} onChange={(value) => set('column_name', value)} options={columnOptions} aria-label={t('data_source_rls_column')} />
            ) : (
              <Input placeholder={t('data_source_rls_column')} value={rule.column_name} onChange={(event) => set('column_name', event.target.value)} />
            )}
          </label>
          <label className="flex flex-col gap-1 text-[13px] lg:col-span-2">
            {t('column_rule_action')}
            <NativeSelect
              className="w-full"
              value={action}
              aria-label={t('column_rule_action')}
              onChange={(event) =>
                onChange({
                  ...rule,
                  action: event.target.value as ColumnRuleFormValue['action'],
                  mask_strategy: event.target.value === 'mask' ? rule.mask_strategy ?? 'fixed' : null,
                })
              }
            >
              {CLS_ACTIONS.map((value) => (
                <NativeSelectOption key={value} value={value}>{t(`column_rule_action_${value}`)}</NativeSelectOption>
              ))}
            </NativeSelect>
          </label>
          <div className="flex flex-col gap-1 text-[13px] lg:col-span-2">
            {action === 'mask' ? (
              <>
                <span>{t('column_rule_strategy')}</span>
                <NativeSelect
                  className="w-full"
                  value={strategy}
                  aria-label={t('column_rule_strategy')}
                  onChange={(event) => set('mask_strategy', event.target.value as ColumnRuleFormValue['mask_strategy'])}
                >
                  {CLS_MASK_STRATEGIES.map((value) => (
                    <NativeSelectOption key={value} value={value}>{t(`column_rule_strategy_${value}`)}</NativeSelectOption>
                  ))}
                </NativeSelect>
              </>
            ) : null}
          </div>
          <label className="flex flex-col gap-1 text-[13px] lg:col-span-2">
            {action === 'mask' && strategy === 'partial' ? (
              <>
                {t('column_rule_keep')}
                <Input inputMode="numeric" value={rule.keep} onChange={(event) => set('keep', event.target.value)} />
              </>
            ) : null}
          </label>
        </div>
        {action === 'deny' ? <Alert variant="warning" className="mt-3" title={t('column_rule_deny_hint')} /> : null}
      </CardContent>
    </Card>
  );
};

export const ColumnPolicyEditorPage: React.FC<{ dataSourceId: string; policyId?: string }> = ({
  dataSourceId,
  policyId,
}) => {
  const t = useTranslations('data_source_detail');
  const router = useRouter();
  const { policies, isLoading: policiesLoading } = useDataSourceCLSPolicies(dataSourceId, true);
  const { schema } = useDataSourceSchema(dataSourceId);
  const createPolicy = useCreateDataSourceCLSPolicy();
  const updatePolicy = useUpdateDataSourceCLSPolicy();
  const policy = useMemo(
    () => (policyId ? policies.find((item) => item.id === policyId) ?? null : null),
    [policies, policyId]
  );
  const [state, setState] = useState<ColumnPolicyFormState>(() => seedState(policy));
  const baseline = useRef<ColumnPolicyFormState>(seedState(policy));

  useEffect(() => {
    const next = seedState(policy);
    baseline.current = next;
    setState(next);
  }, [policy]);

  useEffect(() => {
    if (policyId || typeof window === 'undefined') return;
    const raw = window.sessionStorage.getItem(`${CLS_DRAFT_SESSION_PREFIX}${dataSourceId}`);
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as { rules?: DataSourceCLSRuleRequest[] };
      if (Array.isArray(parsed.rules) && parsed.rules.length) {
        setState((prev) => ({
          ...prev,
          name: prev.name || t('column_policy_suggested_name'),
          rules: parsed.rules!.map(seedColumnRule),
        }));
      }
    } catch {
      return;
    } finally {
      window.sessionStorage.removeItem(`${CLS_DRAFT_SESSION_PREFIX}${dataSourceId}`);
    }
  }, [dataSourceId, policyId, t]);

  const isDirty = !sameState(state, baseline.current);
  const isSaving = createPolicy.isPending || updatePolicy.isPending;
  const backHref = `/data/sources/${dataSourceId}?tab=access&access=column-rules`;
  const goBack = () => router.push(backHref);

  const setField = <K extends keyof ColumnPolicyFormState>(key: K, value: ColumnPolicyFormState[K]) => {
    setState((prev) => ({ ...prev, [key]: value }));
  };
  const updateRule = (index: number, rule: ColumnRuleFormValue) => {
    setState((prev) => ({
      ...prev,
      rules: prev.rules.map((item, itemIndex) => (itemIndex === index ? rule : item)),
    }));
  };
  const addRule = () => {
    setState((prev) => ({ ...prev, rules: [...prev.rules, { ...EMPTY_COLUMN_RULE, sort_order: prev.rules.length }] }));
  };
  const removeRule = (index: number) => {
    setState((prev) => ({ ...prev, rules: prev.rules.filter((_item, itemIndex) => itemIndex !== index) }));
  };
  const payload = (): DataSourceCLSPolicyRequest => ({
    name: state.name.trim(),
    description: state.description.trim() || null,
    enabled: state.enabled,
    settings: state.settings,
    rules: state.rules.map(buildColumnRulePayload),
  });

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
      if (policy) {
        await updatePolicy.mutateAsync({ id: dataSourceId, policyId: policy.id, data: payload() });
      } else {
        await createPolicy.mutateAsync({ id: dataSourceId, data: payload() });
      }
      message.success(policy ? t('column_policy_updated') : t('column_policy_created'));
      goBack();
    } catch (error) {
      message.error(plainError(error, t('column_policy_save_failed')));
    }
  };

  if (policyId && policiesLoading) {
    return (
      <ColumnPolicyEditorFrame>
        <AicserUi>
          <div className={styles.loadingState}><Spinner /></div>
        </AicserUi>
      </ColumnPolicyEditorFrame>
    );
  }

  if (policyId && !policy) {
    return (
      <ColumnPolicyEditorFrame>
        <AicserUi>
          <div className={styles.emptyState}>
            <Empty
              title={t('data_source_access_no_cls_policy')}
              action={
                <Button variant="outline" onClick={goBack}>
                  <ArrowLeft />
                  {t('policy_editor_cancel')}
                </Button>
              }
            />
          </div>
        </AicserUi>
      </ColumnPolicyEditorFrame>
    );
  }

  return (
    <ColumnPolicyEditorFrame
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
          <h2 className={styles.title}>{policy ? policy.name : t('column_policy_new')}</h2>
          <p className={`${styles.description} text-muted-foreground`}>{t('data_source_access_column_policy')}</p>
        </header>
        <div className={styles.body}>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
            <label className="flex flex-col gap-1 text-[13px] xl:col-span-5">
              {t('data_source_rls_policy_name')}
              <Input aria-label={t('data_source_rls_policy_name')} value={state.name} onChange={(event) => setField('name', event.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-[13px] xl:col-span-5">
              {t('data_source_rls_policy_description')}
              <Input aria-label={t('data_source_rls_policy_description')} value={state.description} onChange={(event) => setField('description', event.target.value)} />
            </label>
            <div className="flex flex-col gap-1 text-[13px] xl:col-span-2">
              {t('policy_active')}
              <Switch checked={state.enabled} onCheckedChange={(next) => setField('enabled', next)} aria-label={t('policy_active')} />
            </div>
          </div>
          <div className={styles.editorGrid}>
            {state.rules.map((rule, index) => (
              <ColumnRuleCard
                key={index}
                index={index}
                rule={rule}
                schema={schema}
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
        </div>
      </AicserUi>
    </ColumnPolicyEditorFrame>
  );
};

export default ColumnPolicyEditorPage;

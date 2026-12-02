'use client';

import React from 'react';
import { CircleHelp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { PolicyFormState } from './usePolicyForm';
import { dialog } from '@/lib/ui/dialog';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Input } from '@/components/aicser-ui/input';
import { Switch } from '@/components/aicser-ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/aicser-ui/tooltip';

/**
 * Name / description / active / default-deny header for a policy. Presentational
 * only — it reads `state` and reports edits through `setField` rather than
 * holding its own draft.
 */
export const PolicyForm: React.FC<{
  state: PolicyFormState;
  setField: <K extends keyof PolicyFormState>(key: K, value: PolicyFormState[K]) => void;
}> = ({ state, setField }) => {
  const t = useTranslations('data_source_detail');

  // Disabling a policy compiles to WHERE 1 = 0 rather than "no filtering",
  // so the confirm spells out what actually happens.
  const handleActiveChange = (next: boolean) => {
    if (next) {
      setField('enabled', true);
      return;
    }
    dialog.confirm({
      title: t('policy_active'),
      content: t('policy_active_off_confirm'),
      onOk: () => setField('enabled', false),
      onCancel: () => setField('enabled', true),
    });
  };

  return (
    <AicserUi>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-12">
        <label className="flex flex-col gap-1 text-[13px] xl:col-span-4">
          {t('data_source_rls_policy_name')}
          <Input
            aria-label={t('data_source_rls_policy_name')}
            value={state.name}
            onChange={(event) => setField('name', event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[13px] xl:col-span-4">
          {t('data_source_rls_policy_description')}
          <Input
            aria-label={t('data_source_rls_policy_description')}
            value={state.description}
            onChange={(event) => setField('description', event.target.value)}
          />
        </label>
        <div className="flex flex-col gap-1 text-[13px] xl:col-span-2">
          {t('policy_active')}
          <Switch checked={state.enabled} onCheckedChange={handleActiveChange} aria-label={t('policy_active')} />
        </div>
        <div className="flex flex-col gap-1 text-[13px] xl:col-span-2">
          <span className="inline-flex items-center gap-1">
            {t('data_source_rls_default_deny')}
            <Tooltip>
              <TooltipTrigger asChild>
                <button type="button" className="inline-flex text-muted-foreground" aria-label={t('default_deny_help')}>
                  <CircleHelp className="size-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent>{t('default_deny_help')}</TooltipContent>
            </Tooltip>
          </span>
          <Switch
            checked={state.defaultDeny}
            onCheckedChange={(next) => setField('defaultDeny', next)}
            aria-label={t('data_source_rls_default_deny')}
          />
        </div>
      </div>
    </AicserUi>
  );
};

export default PolicyForm;

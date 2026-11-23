import React, { useEffect, useRef, useState } from 'react';
import { Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Spinner } from '@/components/aicser-ui/spinner';
import { notify } from '@/lib/ui/notify';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { AppearanceForm } from './forms/AppearanceForm';
import type { AppearanceFormValues } from '../types';

export const AppearanceTab: React.FC = () => {
  const t = useTranslations('settings');
  const { appearanceSettings, loading, updateAppearanceSettings } = useSettingsStore();
  const [values, setValues] = useState<AppearanceFormValues>({
    compact_mode: false,
    number_format: '1,234.56',
  });
  const ready = useRef(false);

  // Data fetching is now handled by the parent SettingsPage based on active tab

  useEffect(() => {
    if (appearanceSettings) {
      ready.current = true;
      setValues({
        compact_mode: appearanceSettings.compact_mode ?? false,
        number_format: appearanceSettings.number_format || '1,234.56',
      });
    }
  }, [appearanceSettings]);

  const handleSubmit = async (current: AppearanceFormValues) => {
    if (!ready.current) return;
    try {
      await updateAppearanceSettings(current);
      notify.success(t('appearance_update_success'));
      notify.info(t('appearance_refresh_hint'));
    } catch (error: unknown) {
      notify.error(error instanceof Error ? error.message : t('appearance_update_failed'));
    }
  };

  return (
    <AicserUi>
      <Card className="max-w-xl">
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-start justify-between gap-3">
            <h3 className="flex items-center gap-2 text-sm font-medium">
              <Globe className="size-4" />
              {t('appearance_title')}
            </h3>
            <Button disabled={loading} onClick={() => void handleSubmit(values)}>
              {loading ? <Spinner /> : null}
              {t('save_changes')}
            </Button>
          </div>

          <div>
            <p className="text-sm font-medium">{t('appearance_customize_title')}</p>
            <p className="text-sm text-muted-foreground">{t('appearance_customize_desc')}</p>
          </div>

          <AppearanceForm values={values} onChange={(patch) => setValues((current) => ({ ...current, ...patch }))} />

          <p className="border-t border-border pt-4 text-xs text-muted-foreground">{t('appearance_refresh_hint')}</p>
        </CardContent>
      </Card>
    </AicserUi>
  );
};

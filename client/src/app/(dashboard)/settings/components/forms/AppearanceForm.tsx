import React from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Field, FieldContent, FieldDescription, FieldLabel } from '@/components/aicser-ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Switch } from '@/components/aicser-ui/switch';
import { AppearanceFormValues } from '../../types';

const NUMBER_FORMATS = ['1,234.56', '1.234,56', '1 234.56'] as const;

interface AppearanceFormProps {
  values: AppearanceFormValues;
  onChange: (patch: Partial<AppearanceFormValues>) => void;
  disabled?: boolean;
}

/** Display-only preferences. Theme, language, and date format live in General to avoid duplication. */
export const AppearanceForm: React.FC<AppearanceFormProps> = ({ values, onChange, disabled = false }) => {
  const t = useTranslations('settings');
  return (
    <AicserUi>
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        {t('appearance_general_settings_hint')}{' '}
        <Link href="/settings?tab=general" className="text-primary underline underline-offset-4">
          {t('tab_general')}
        </Link>
        .
      </p>

      <Field orientation="horizontal">
        <FieldContent>
          <FieldLabel htmlFor="appearance-compact">{t('appearance_compact_mode')}</FieldLabel>
          <FieldDescription>{t('appearance_compact_mode_desc')}</FieldDescription>
        </FieldContent>
        <Switch
          id="appearance-compact"
          checked={values.compact_mode}
          disabled={disabled}
          onCheckedChange={(compact_mode) => onChange({ compact_mode })}
        />
      </Field>

      <Field>
        <FieldLabel htmlFor="appearance-number-format">{t('appearance_number_format')}</FieldLabel>
        <FieldDescription>{t('appearance_number_format_desc')}</FieldDescription>
        <NativeSelect
          id="appearance-number-format"
          className="w-full"
          disabled={disabled}
          value={values.number_format}
          onChange={(e) => onChange({ number_format: e.target.value })}
        >
          {values.number_format && !NUMBER_FORMATS.includes(values.number_format as (typeof NUMBER_FORMATS)[number]) ? (
            <NativeSelectOption value={values.number_format}>{values.number_format}</NativeSelectOption>
          ) : null}
          <NativeSelectOption value="1,234.56">{t('appearance_number_format_us')}</NativeSelectOption>
          <NativeSelectOption value="1.234,56">{t('appearance_number_format_eu')}</NativeSelectOption>
          <NativeSelectOption value="1 234.56">{t('appearance_number_format_space')}</NativeSelectOption>
        </NativeSelect>
      </Field>
    </div>
    </AicserUi>
  );
};

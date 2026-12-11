import React, { useMemo } from 'react';
import { Globe } from 'lucide-react';
import { useTranslations } from 'next-intl';
import Link from 'next/link';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Combobox, type ComboboxOption } from '@/components/aicser-ui/combobox';
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Textarea } from '@/components/aicser-ui/textarea';
import { CountryFlagIcon } from '@/components/CountryFlagIcon/CountryFlagIcon';
import { COUNTRY_OPTIONS } from '@/config/countries';

/** Fields this form edits. Timezone is not one of them (it lives under General). */
export type ProfileFields = {
  first_name: string;
  last_name: string;
  email: string;
  username: string;
  phone_number: string;
  company: string;
  location: string;
  bio: string;
  job_role: string;
  industry: string;
  company_size: string;
  data_experience: string;
  primary_use_case: string;
  data_frequency: string;
};

/** Same choices as onboarding asks (stored values; labels from the shared onboarding strings). */
const USE_CASES = [
  ['data_analysis', 'use_case_data_analysis'],
  ['business_intelligence', 'use_case_business_intelligence'],
  ['sales_analytics', 'use_case_sales_analytics'],
  ['marketing_analytics', 'use_case_marketing_analytics'],
  ['operational_monitoring', 'use_case_operational_monitoring'],
  ['financial_reporting', 'use_case_financial_reporting'],
  ['customer_analytics', 'use_case_customer_analytics'],
  ['just_exploring', 'goal_just_exploring'],
] as const;

const COMPANY_SIZES = ['1-10', '11-50', '51-200', '201-1000', '1000+'] as const;
const EXPERIENCE = ['beginner', 'intermediate', 'advanced', 'expert'] as const;
const FREQUENCY = ['daily', 'weekly', 'monthly', 'occasionally'] as const;

export type ProfileFieldErrors = Partial<Record<'first_name' | 'email', string>>;

interface ProfileFormProps {
  values: ProfileFields;
  onChange: (patch: Partial<ProfileFields>) => void;
  errors?: ProfileFieldErrors;
  disabled?: boolean;
  /** Company comes from the organization; only someone who can edit it gets the link there. */
  companyManaged?: boolean;
  canEditOrganization?: boolean;
}

export const ProfileForm: React.FC<ProfileFormProps> = ({
  values,
  onChange,
  errors,
  disabled = false,
  companyManaged = false,
  canEditOrganization = false,
}) => {
  const t = useTranslations('settings');
  const tOnb = useTranslations('onboarding');
  // Countries the user can currently pick from, plus (if the stored value predates
  // this dropdown - it used to be a free-text "City, Country" field) the raw legacy
  // value as one extra option, so a switch to a fixed list never makes an existing
  // profile's Location silently go blank. "Not set" clears it, the way allowClear did.
  const currentLocation = values.location ?? '';
  const locationOptions = useMemo(() => {
    const known: ComboboxOption[] = COUNTRY_OPTIONS.map((c) => ({
      value: c.name,
      label: c.name,
      icon: <CountryFlagIcon countryCode={c.code} width={18} />,
    }));
    const options =
      currentLocation && !COUNTRY_OPTIONS.some((c) => c.name === currentLocation)
        ? [
            {
              value: currentLocation,
              label: currentLocation,
              icon: <Globe className="size-4 text-muted-foreground" />,
            },
            ...known,
          ]
        : known;
    return currentLocation ? [{ value: '', label: t('not_set') }, ...options] : options;
  }, [currentLocation, t]);

  const experienceLabel: Record<(typeof EXPERIENCE)[number], string> = {
    beginner: t('profile_experience_beginner'),
    intermediate: t('profile_experience_intermediate'),
    advanced: t('profile_experience_advanced'),
    expert: t('profile_experience_expert'),
  };
  const frequencyLabel: Record<(typeof FREQUENCY)[number], string> = {
    daily: t('profile_frequency_daily'),
    weekly: t('profile_frequency_weekly'),
    monthly: t('profile_frequency_monthly'),
    occasionally: t('profile_frequency_occasionally'),
  };

  const extraOption = (current: string | undefined, known: readonly string[]) =>
    current && !known.includes(current) ? <NativeSelectOption value={current}>{current}</NativeSelectOption> : null;

  return (
    <AicserUi>
    <div className="flex w-full flex-col gap-4">
      <div className="grid w-full grid-cols-1 gap-4 gap-x-6 lg:grid-cols-2">
        <Field data-invalid={errors?.first_name ? true : undefined}>
          <FieldLabel htmlFor="profile-first-name">{t('profile_first_name')}</FieldLabel>
          <Input
            id="profile-first-name"
            className="w-full"
            placeholder={t('profile_first_name')}
            value={values.first_name}
            disabled={disabled}
            aria-invalid={errors?.first_name ? true : undefined}
            onChange={(e) => onChange({ first_name: e.target.value })}
          />
          {errors?.first_name ? <FieldError>{errors.first_name}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-last-name">{t('profile_last_name')}</FieldLabel>
          <Input
            id="profile-last-name"
            className="w-full"
            placeholder={t('profile_last_name')}
            value={values.last_name ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ last_name: e.target.value })}
          />
        </Field>
        <Field data-invalid={errors?.email ? true : undefined}>
          <FieldLabel htmlFor="profile-email">{t('profile_email')}</FieldLabel>
          <Input
            id="profile-email"
            className="w-full"
            placeholder={t('profile_email_placeholder')}
            value={values.email}
            disabled
            aria-invalid={errors?.email ? true : undefined}
            onChange={(e) => onChange({ email: e.target.value })}
          />
          {errors?.email ? <FieldError>{errors.email}</FieldError> : null}
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-username">{t('profile_username')}</FieldLabel>
          <Input
            id="profile-username"
            className="w-full"
            placeholder={t('profile_username_placeholder')}
            value={values.username ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ username: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-phone">{t('profile_phone')}</FieldLabel>
          <Input
            id="profile-phone"
            className="w-full"
            placeholder={t('profile_phone')}
            value={values.phone_number ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ phone_number: e.target.value })}
          />
        </Field>
        {/* The organization owns its name: a greyed-out copy here only repeated it. */}
        {companyManaged ? null : (
        <Field>
          <FieldLabel htmlFor="profile-company">{t('profile_company')}</FieldLabel>
          <Input
            id="profile-company"
            className="w-full"
            placeholder={t('profile_company')}
            value={values.company ?? ''}
            disabled={disabled || companyManaged}
            onChange={(e) => onChange({ company: e.target.value })}
          />
          {companyManaged && !canEditOrganization ? (
            <FieldDescription>{t('profile_company_managed')}</FieldDescription>
          ) : null}
          {companyManaged && canEditOrganization ? (
            <FieldDescription>
              <Link href="/settings?tab=organization">{t('profile_company_change')}</Link>
            </FieldDescription>
          ) : null}
        </Field>
        )}
        <Field>
          <FieldLabel htmlFor="profile-location">{t('profile_location')}</FieldLabel>
          <Combobox
            id="profile-location"
            value={currentLocation}
            onChange={(location) => onChange({ location })}
            options={locationOptions}
            placeholder={t('profile_location_placeholder')}
            searchPlaceholder={t('profile_location_placeholder')}
            aria-label={t('profile_location')}
            disabled={disabled}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-job-role">{t('profile_job_role')}</FieldLabel>
          <Input
            id="profile-job-role"
            className="w-full"
            placeholder={t('profile_job_role')}
            value={values.job_role ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ job_role: e.target.value })}
          />
        </Field>
        {companyManaged ? null : (
          <>
        <Field>
          <FieldLabel htmlFor="profile-industry">{t('profile_industry')}</FieldLabel>
          <Input
            id="profile-industry"
            className="w-full"
            placeholder={t('profile_industry')}
            value={values.industry ?? ''}
            disabled={disabled}
            onChange={(e) => onChange({ industry: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-company-size">{t('profile_company_size')}</FieldLabel>
          <NativeSelect
            id="profile-company-size"
            className="w-full"
            disabled={disabled}
            value={values.company_size ?? ''}
            onChange={(e) => onChange({ company_size: e.target.value })}
          >
            <NativeSelectOption value="" disabled>
              {t('profile_select_company_size')}
            </NativeSelectOption>
            {extraOption(values.company_size, COMPANY_SIZES)}
            {COMPANY_SIZES.map((size) => (
              <NativeSelectOption key={size} value={size}>
                {size}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
          </>
        )}
      </div>

      {/* Sign-up questions: kept and editable, folded so the profile reads as who you are. */}
      <details className="rounded-lg border border-border px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">{t('profile_usage_section')}</summary>
        <p className="mt-1 text-xs text-muted-foreground">{t('profile_usage_section_help')}</p>
        <div className="mt-3 grid w-full grid-cols-1 gap-4 gap-x-6 lg:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="profile-experience">{t('profile_data_experience')}</FieldLabel>
          <NativeSelect
            id="profile-experience"
            className="w-full"
            disabled={disabled}
            value={values.data_experience ?? ''}
            onChange={(e) => onChange({ data_experience: e.target.value })}
          >
            <NativeSelectOption value="" disabled>
              {t('profile_select_experience_level')}
            </NativeSelectOption>
            {extraOption(values.data_experience, EXPERIENCE)}
            {EXPERIENCE.map((level) => (
              <NativeSelectOption key={level} value={level}>
                {experienceLabel[level]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-use-case">{t('profile_primary_use_case')}</FieldLabel>
          <NativeSelect
            id="profile-use-case"
            className="w-full"
            disabled={disabled}
            value={values.primary_use_case ?? ''}
            onChange={(e) => onChange({ primary_use_case: e.target.value })}
          >
            <NativeSelectOption value="">{t('profile_primary_use_case')}</NativeSelectOption>
            {extraOption(
              values.primary_use_case,
              USE_CASES.map(([value]) => value),
            )}
            {USE_CASES.map(([value, key]) => (
              <NativeSelectOption key={value} value={value}>
                {tOnb(key)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field>
          <FieldLabel htmlFor="profile-frequency">{t('profile_data_frequency')}</FieldLabel>
          <NativeSelect
            id="profile-frequency"
            className="w-full"
            disabled={disabled}
            value={values.data_frequency ?? ''}
            onChange={(e) => onChange({ data_frequency: e.target.value })}
          >
            <NativeSelectOption value="" disabled>
              {t('profile_select_frequency')}
            </NativeSelectOption>
            {extraOption(values.data_frequency, FREQUENCY)}
            {FREQUENCY.map((freq) => (
              <NativeSelectOption key={freq} value={freq}>
                {frequencyLabel[freq]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        </div>
      </details>

      {/* Timezone lives in Preferences, the sub-tab beside this one (a different backend field, /users/settings);
          no copy here, so the two never drift. */}

      <Field>
        <FieldLabel htmlFor="profile-bio">{t('profile_bio')}</FieldLabel>
        <Textarea
          id="profile-bio"
          className="w-full"
          rows={4}
          placeholder={t('profile_bio_placeholder')}
          maxLength={500}
          value={values.bio ?? ''}
          disabled={disabled}
          onChange={(e) => onChange({ bio: e.target.value })}
        />
        <span className="text-right text-xs text-muted-foreground">{(values.bio ?? '').length}/500</span>
      </Field>
    </div>
    </AicserUi>
  );
};

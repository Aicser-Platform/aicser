'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, Clock, DollarSign } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Card, CardContent } from '@/components/aicser-ui/card';
import { Combobox, type ComboboxOption } from '@/components/aicser-ui/combobox';
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from '@/components/aicser-ui/field';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Switch } from '@/components/aicser-ui/switch';
import { LocaleFlagIcon } from '@/components/LocaleFlagIcon/LocaleFlagIcon';
import {
  LOCALE_OPTIONS,
  DEFAULT_LOCALE,
  TIMEZONE_OPTIONS,
  DATE_FORMAT_OPTIONS,
  CURRENCY_OPTIONS,
} from '@/config/locales';
import { notify } from '@/lib/ui/notify';
import { fetchApi } from '@/utils/api';
import { setVoiceRepliesKnown, voiceRepliesFrom } from '@/lib/voice/voiceReplies';
import { setAiBuddyLook, useAiBuddyLook, type AiBuddyLook } from '@/lib/ai/buddyLook';
import { AiBuddy } from '@/components/ai/AiBuddy';
import type { TabComponentProps } from '../page';

type GeneralValues = {
  language: string;
  timezone: string;
  dateFormat: string;
  currency: string;
  theme: string;
  autoSave: boolean;
  notifications: boolean;
  dataSharing: boolean;
  voiceReplies: boolean;
};

const DEFAULTS: GeneralValues = {
  language: DEFAULT_LOCALE,
  timezone: 'UTC',
  dateFormat: 'MM/DD/YYYY',
  currency: 'USD',
  theme: 'light',
  autoSave: true,
  notifications: true,
  dataSharing: false,
  voiceReplies: true,
};

const THEMES = ['light', 'dark', 'auto'] as const;

const AISER_THEME_MODE_KEY = 'aiser_theme_mode';

function persistThemeModeAndNotify(theme: string) {
  if (typeof window === 'undefined') return;
  try {
    if (theme === 'auto') window.localStorage.setItem(AISER_THEME_MODE_KEY, 'auto');
    else if (theme === 'dark') window.localStorage.setItem(AISER_THEME_MODE_KEY, 'dark');
    else window.localStorage.setItem(AISER_THEME_MODE_KEY, 'light');
    window.dispatchEvent(new Event('aiser-theme-preference'));
  } catch {
    /* ignore */
  }
}

/** Keep a stored value visible when it is not one of the built-in choices. */
function withCurrent(options: ComboboxOption[], current: string): ComboboxOption[] {
  if (current && !options.some((option) => option.value === current)) {
    return [{ value: current, label: current }, ...options];
  }
  return options;
}

export const GeneralTab: React.FC<TabComponentProps> = ({ onSetAction }) => {
  const t = useTranslations('settings');
  const [values, setValues] = useState<GeneralValues>(DEFAULTS);
  const [errors, setErrors] = useState<{ language?: string; timezone?: string }>({});
  const [loading, setLoading] = useState(false);
  const [loadingSettings, setLoadingSettings] = useState(true);

  const submitRef = useRef<() => void>(() => {});
  submitRef.current = () => {
    void onFinish(values);
  };

  useEffect(() => {
    onSetAction?.(
      <AicserUi>
        <Button disabled={loading} onClick={() => submitRef.current()}>
          {loading ? <Spinner /> : null}
          {t('save')}
        </Button>
      </AicserUi>,
    );
  }, [loading, onSetAction, t]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await fetchApi('users/settings');
        if (!cancelled && data?.settings && typeof data.settings === 'object') {
          const s = data.settings as Record<string, unknown>;
          const serverTheme = (s.theme as string) || DEFAULTS.theme;
          // Prefer explicit local theme (header toggle / last session) over stale server value
          let theme = serverTheme;
          if (typeof window !== 'undefined') {
            const ls = window.localStorage.getItem(AISER_THEME_MODE_KEY);
            if (ls === 'dark' || ls === 'light' || ls === 'auto') {
              theme = ls;
            }
          }
          setValues({
            language: (s.language as string) ?? DEFAULTS.language,
            timezone: (s.timezone as string) ?? DEFAULTS.timezone,
            dateFormat: (s.dateFormat as string) ?? DEFAULTS.dateFormat,
            currency: (s.currency as string) ?? DEFAULTS.currency,
            theme,
            autoSave: (s.autoSave as boolean) ?? DEFAULTS.autoSave,
            notifications: (s.notifications as boolean) ?? DEFAULTS.notifications,
            dataSharing: (s.dataSharing as boolean) ?? DEFAULTS.dataSharing,
            voiceReplies: voiceRepliesFrom(s),
          });
          persistThemeModeAndNotify(theme);
        }
      } catch {
        if (!cancelled) {
          setValues(DEFAULTS);
          persistThemeModeAndNotify(DEFAULTS.theme);
        }
      } finally {
        if (!cancelled) setLoadingSettings(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const languageOptions = useMemo(
    () =>
      withCurrent(
        LOCALE_OPTIONS.map(({ value, label, nativeName, regionEn }) => ({
          value,
          label,
          description: `${nativeName} — ${regionEn}`,
          keywords: `${nativeName} ${regionEn}`,
          icon: <LocaleFlagIcon locale={value} width={18} title={`${nativeName} — ${regionEn}`} />,
        })),
        values.language,
      ),
    [values.language],
  );
  const timezoneOptions = useMemo(
    () =>
      withCurrent(
        TIMEZONE_OPTIONS.map(({ value, label, offset }) => ({
          value,
          label,
          description: offset || undefined,
          icon: <Clock className="size-4 text-muted-foreground" />,
        })),
        values.timezone,
      ),
    [values.timezone],
  );
  const dateOptions = useMemo(
    () =>
      withCurrent(
        DATE_FORMAT_OPTIONS.map(({ value, label, example }) => ({
          value,
          label,
          description: example,
          icon: <Calendar className="size-4 text-muted-foreground" />,
        })),
        values.dateFormat,
      ),
    [values.dateFormat],
  );
  const currencyOptions = useMemo(
    () =>
      withCurrent(
        CURRENCY_OPTIONS.map(({ value, label, symbol }) => ({
          value,
          label,
          description: symbol,
          icon: <DollarSign className="size-4 text-muted-foreground" />,
        })),
        values.currency,
      ),
    [values.currency],
  );

  const patch = (next: Partial<GeneralValues>) => {
    setValues((current) => ({ ...current, ...next }));
    setErrors((current) => ({
      ...current,
      ...(next.language !== undefined ? { language: undefined } : null),
      ...(next.timezone !== undefined ? { timezone: undefined } : null),
    }));
  };

  const onFinish = async (current: GeneralValues) => {
    // The form isn't on screen yet; submitting the defaults would overwrite stored settings.
    if (loadingSettings) return;
    const nextErrors: { language?: string; timezone?: string } = {};
    if (!current.language) nextErrors.language = `'${t('language')}' is required`;
    if (!current.timezone) nextErrors.timezone = `'${t('timezone')}' is required`;
    setErrors(nextErrors);
    if (nextErrors.language || nextErrors.timezone) return;

    setLoading(true);
    try {
      // timeFormat, emailUpdates and marketingEmails were never fields on this form,
      // so a save does not send them. The settings PATCH only updates keys it receives.
      // The header bell lives on Notifications. Sending the copy loaded here
      // would put back an older value when General is saved later.
      const rest: Record<string, unknown> = { ...current };
      delete rest.notifications;
      await fetchApi('users/settings', {
        method: 'PATCH',
        body: JSON.stringify(rest),
        headers: { 'Content-Type': 'application/json' },
      });
      if (current.language) {
        window.dispatchEvent(new CustomEvent('aicser-locale-change', { detail: current.language }));
      }
      persistThemeModeAndNotify(current.theme || DEFAULTS.theme);
      setVoiceRepliesKnown(current.voiceReplies);
      notify.success(t('saved'));
    } catch {
      notify.error(t('save_failed'));
    } finally {
      setLoading(false);
    }
  };

  if (loadingSettings) {
    return (
      <AicserUi>
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-8">
            <Spinner label={t('loading')} />
            <p className="text-sm text-muted-foreground">{t('loading')}</p>
          </CardContent>
        </Card>
      </AicserUi>
    );
  }

  return (
    <AicserUi>
      <div className="flex flex-col gap-5">
        <Card>
          <CardContent className="flex flex-col gap-4">
            <h3 className="text-sm font-medium">{t('language_region')}</h3>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Field data-invalid={errors.language ? true : undefined}>
                <FieldLabel htmlFor="general-language">{t('language')}</FieldLabel>
                <Combobox
                  id="general-language"
                  value={values.language}
                  onChange={(language) => patch({ language })}
                  options={languageOptions}
                  placeholder={t('select_language')}
                  searchPlaceholder={t('select_language')}
                  aria-label={t('language')}
                />
                {errors.language ? <FieldError>{errors.language}</FieldError> : null}
              </Field>
              <Field data-invalid={errors.timezone ? true : undefined}>
                <FieldLabel htmlFor="general-timezone">{t('timezone')}</FieldLabel>
                <Combobox
                  id="general-timezone"
                  value={values.timezone}
                  onChange={(timezone) => patch({ timezone })}
                  options={timezoneOptions}
                  placeholder={t('select_timezone')}
                  searchPlaceholder={t('select_timezone')}
                  aria-label={t('timezone')}
                />
                {errors.timezone ? <FieldError>{errors.timezone}</FieldError> : null}
              </Field>
              <Field>
                <FieldLabel htmlFor="general-date">{t('date_format')}</FieldLabel>
                <Combobox
                  id="general-date"
                  value={values.dateFormat}
                  onChange={(dateFormat) => patch({ dateFormat })}
                  options={dateOptions}
                  placeholder={t('select_date_format')}
                  searchPlaceholder={t('select_date_format')}
                  aria-label={t('date_format')}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="general-currency">{t('currency')}</FieldLabel>
                <Combobox
                  id="general-currency"
                  value={values.currency}
                  onChange={(currency) => patch({ currency })}
                  options={currencyOptions}
                  placeholder={t('select_currency')}
                  searchPlaceholder={t('select_currency')}
                  aria-label={t('currency')}
                />
              </Field>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex flex-col gap-4">
            <h3 className="text-sm font-medium">{t('display_preferences')}</h3>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="general-theme">{t('theme')}</FieldLabel>
                <FieldDescription>{t('theme_tooltip')}</FieldDescription>
                <NativeSelect
                  id="general-theme"
                  className="w-full"
                  value={values.theme}
                  onChange={(e) => {
                    const theme = e.target.value;
                    patch({ theme });
                    persistThemeModeAndNotify(theme);
                  }}
                >
                  {THEMES.includes(values.theme as (typeof THEMES)[number]) ? null : (
                    <NativeSelectOption value={values.theme}>{values.theme}</NativeSelectOption>
                  )}
                  <NativeSelectOption value="light">{t('theme_light')}</NativeSelectOption>
                  <NativeSelectOption value="dark">{t('theme_dark')}</NativeSelectOption>
                  <NativeSelectOption value="auto">{t('theme_system')}</NativeSelectOption>
                </NativeSelect>
              </Field>
            </div>
            <AiCharacterField />
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="general-autosave">{t('auto_save')}</FieldLabel>
              </FieldContent>
              <Switch
                id="general-autosave"
                checked={values.autoSave}
                onCheckedChange={(autoSave) => patch({ autoSave })}
              />
            </Field>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="general-voice-replies">{t('voice_replies')}</FieldLabel>
                <FieldDescription>{t('voice_replies_tooltip')}</FieldDescription>
              </FieldContent>
              <Switch
                id="general-voice-replies"
                checked={values.voiceReplies}
                onCheckedChange={(voiceReplies) => patch({ voiceReplies })}
              />
            </Field>
            <p className="m-0 text-sm text-muted-foreground">
              {t('notifications_moved')}{' '}
              <a className="text-primary-hover" href="/settings?tab=notifications">{t('notifications')}</a>
            </p>
            <Field orientation="horizontal">
              <FieldContent>
                <FieldLabel htmlFor="general-sharing">{t('data_sharing')}</FieldLabel>
              </FieldContent>
              <Switch
                id="general-sharing"
                checked={values.dataSharing}
                onCheckedChange={(dataSharing) => patch({ dataSharing })}
              />
            </Field>
          </CardContent>
        </Card>
      </div>
    </AicserUi>
  );
};

/** How Aicser's AI looks beside its answers (same choice as Aicser Desktop): applies at once, on this browser. */
function AiCharacterField() {
  const t = useTranslations('settings');
  const look = useAiBuddyLook();
  const options: { look: AiBuddyLook; label: string }[] = [
    { look: 'cube', label: t('ai_character_cube') },
    { look: 'dolphin', label: t('ai_character_dolphin') },
  ];
  return (
    <Field orientation="horizontal">
      <FieldContent>
        <FieldLabel id="general-ai-character">{t('ai_character')}</FieldLabel>
        <FieldDescription>{t('ai_character_hint')}</FieldDescription>
      </FieldContent>
      <div role="radiogroup" aria-labelledby="general-ai-character" className="flex shrink-0 gap-2">
        {options.map((option) => (
          <button
            key={option.look}
            type="button"
            role="radio"
            aria-checked={look === option.look}
            onClick={() => setAiBuddyLook(option.look)}
            className={`flex flex-col items-center gap-1 rounded-md border px-3 py-2 text-xs hover:bg-muted ${
              look === option.look ? 'border-primary bg-muted' : ''
            }`}
          >
            <AiBuddy size={40} look={option.look} />
            {option.label}
          </button>
        ))}
      </div>
    </Field>
  );
}

export default GeneralTab;

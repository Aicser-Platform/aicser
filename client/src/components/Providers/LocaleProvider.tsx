'use client';

import { ReactNode, useCallback, useEffect, useRef, useState } from 'react';
import { IntlErrorCode, NextIntlClientProvider, type IntlError } from 'next-intl';
import { DEFAULT_LOCALE, loadDayjsLocale } from '@/config/locales';
import { applyTypographyForLocale } from '@/config/typography';
import { mergeMessagesWithEnglishFallback } from '@/utils/mergeMessagesWithEnglish';
import { loadLocaleMessages } from '@/utils/loadLocaleMessages';
import { BootSkeleton } from '@/components/ui/BootSkeleton';
import { fetchApi } from '@/utils/api';
import { getCeBearerToken } from '@/auth/ce/bearerToken';
import { useAuthStore } from '@/stores/useAuthStore';

function getBrowserTimezone(): string {
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    } catch {
        return 'UTC';
    }
}

function getInitialTimezone(): string {
    if (typeof window !== 'undefined') {
        const saved = window.localStorage.getItem('aiser_timezone');
        if (saved) return saved;
    }
    return getBrowserTimezone();
}

function waitForAuthSettled(maxMs = 4000): Promise<void> {
    return new Promise((resolve) => {
        if (!useAuthStore.getState().authLoading) {
            resolve();
            return;
        }
        const started = Date.now();
        const interval = window.setInterval(() => {
            if (!useAuthStore.getState().authLoading || Date.now() - started >= maxMs) {
                window.clearInterval(interval);
                resolve();
            }
        }, 50);
    });
}

/** What shows for a missing text while it's fetched: "company.review.col_goal" reads "Goal". */
export function readableKey({ key }: { key: string }): string {
    const words = (key.split('.').pop() ?? '').replace(/^(tab|col|status|st|why)_/, '').replace(/_/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
}

export function LocaleProvider({ children }: { children: ReactNode }) {
    const [locale, setLocale] = useState<string>(DEFAULT_LOCALE);
    const [timeZone, setTimeZone] = useState<string>(() => getInitialTimezone());
    const [messages, setMessages] = useState<Record<string, unknown> | null>(null);

    const loadLocaleData = async (targetLocale: string) => {
        try {
            const [loaded, en] = await Promise.all([
                loadLocaleMessages(targetLocale),
                targetLocale === DEFAULT_LOCALE ? null : loadLocaleMessages(DEFAULT_LOCALE),
                loadDayjsLocale(targetLocale).catch(() => targetLocale),
            ]);
            if (!en) {
                setMessages(loaded);
            } else {
                setMessages(mergeMessagesWithEnglishFallback(en, loaded));
            }
            setLocale(targetLocale);
            applyTypographyForLocale(targetLocale);
            if (typeof window !== 'undefined') {
                localStorage.setItem('aiser_locale', targetLocale);
            }
        } catch (error) {
            console.error(`Failed to load locale ${targetLocale}:`, error);
            const fallback = await loadLocaleMessages(DEFAULT_LOCALE);
            await loadDayjsLocale(DEFAULT_LOCALE).catch(() => DEFAULT_LOCALE);
            setMessages(fallback);
            setLocale(DEFAULT_LOCALE);
        }
    };

    useEffect(() => {
        async function initLocale() {
            // Paint first with the language this browser last used; the account's saved language
            // only replaces it if it differs.
            const saved = localStorage.getItem('aiser_locale') || DEFAULT_LOCALE;
            await loadLocaleData(saved);
            await waitForAuthSettled();
            const { isAuthenticated } = useAuthStore.getState();
            if (!isAuthenticated && !getCeBearerToken()) return;
            const data = await fetchApi('users/settings').catch(() => null);
            const language = data?.settings?.language;
            if (language && language !== saved) {
                await loadLocaleData(language);
                window.dispatchEvent(new CustomEvent('aicser-locale-change', { detail: language }));
            }
            const userTz = data?.settings?.timezone;
            if (typeof userTz === 'string' && userTz.trim()) {
                setTimeZone(userTz.trim());
                localStorage.setItem('aiser_timezone', userTz.trim());
            }
        }
        void initLocale();
    }, []);

    useEffect(() => {
        const handleLocaleChange = (e: Event) => {
            const newLocale = (e as CustomEvent<string>).detail;
            if (newLocale && newLocale !== locale) {
                void loadLocaleData(newLocale);
            }
        };
        const handleTimezoneChange = (e: Event) => {
            const newTz = (e as CustomEvent<string>).detail;
            const resolved = (typeof newTz === 'string' && newTz.trim()) || getBrowserTimezone();
            setTimeZone(resolved);
            if (typeof window !== 'undefined') {
                localStorage.setItem('aiser_timezone', resolved);
            }
        };

        window.addEventListener('aicser-locale-change', handleLocaleChange);
        window.addEventListener('aicser-timezone-change', handleTimezoneChange);
        return () => {
            window.removeEventListener('aicser-locale-change', handleLocaleChange);
            window.removeEventListener('aicser-timezone-change', handleTimezoneChange);
        };
    }, [locale]);

    // A tab left open across a release holds that day's wording, so a new page's text would show as raw keys. The
    // first one missing fetches the wording again (the browser's copy is checked by ETag); one that's still missing
    // isn't asked for twice.
    const asked = useRef(new Set<string>());
    const refetching = useRef(false);
    const onError = useCallback((error: IntlError) => {
        if (process.env.NODE_ENV !== 'production') console.error(error);
        if (error.code !== IntlErrorCode.MISSING_MESSAGE) return;
        const known = asked.current.has(error.message);
        asked.current.add(error.message);
        if (known || refetching.current) return;
        refetching.current = true;
        window.setTimeout(() => void loadLocaleData(locale).finally(() => { refetching.current = false; }), 0);
        // loadLocaleData only sets state.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [locale]);

    if (!messages) {
        return <BootSkeleton />;
    }

    return (
        <NextIntlClientProvider key={locale} locale={locale} messages={messages} timeZone={timeZone}
            onError={onError} getMessageFallback={readableKey}>
            {children}
        </NextIntlClientProvider>
    );
}

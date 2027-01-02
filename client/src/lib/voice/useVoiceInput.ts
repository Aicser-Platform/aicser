'use client';

/**
 * The mic behind every ask box: speak and the words land in the box (after what's already typed), stop to keep them.
 * Leaving the page turns the microphone off. ``askedByVoice``: something in the box was spoken since the last send,
 * so the reply is read back (see speech.ts); fixing a word by hand keeps it.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { notify } from '@/lib/ui/notify';
import { startVoice, type VoiceSession } from './voiceInput';

export type VoiceProblem = 'denied' | 'unavailable' | 'empty';

/** The UI language as a speech tag the browser knows (km → km-KH, zh → zh-CN). */
export function speechLang(locale: string): string {
  if (locale.includes('-')) return locale;
  const region: Record<string, string> = { en: 'en-US', km: 'km-KH', zh: 'zh-CN', ja: 'ja-JP', vi: 'vi-VN', th: 'th-TH', id: 'id-ID',
    es: 'es-ES', fr: 'fr-FR', de: 'de-DE' };
  return region[locale] ?? (typeof navigator !== 'undefined' ? navigator.language : 'en-US');
}

export function useVoiceInput({
  value,
  onChange,
  server = true,
  onProblem,
}: {
  value: string;
  onChange: (text: string) => void;
  /** false for a published assistant's visitors: the browser's own voice to text only. */
  server?: boolean;
  /** Shown as a toast when left out. */
  onProblem?: (problem: VoiceProblem, message: string) => void;
}) {
  const t = useTranslations('voice');
  const lang = speechLang(useLocale());
  const [recording, setRecording] = useState(false);
  const [askedByVoice, setAskedByVoice] = useState(false);
  const session = useRef<VoiceSession | null>(null);
  const stopRequested = useRef(false);

  const stop = useCallback(() => {
    // Stopped before the mic was granted: the session isn't here yet, so it stops on arrival.
    stopRequested.current = true;
    session.current?.stop();
    setRecording(false);
  }, []);

  const start = useCallback(() => {
    stopRequested.current = false;
    const typed = value.trimEnd();
    setRecording(true);
    notify.info({ content: t('listening'), duration: 2, key: 'voice' });
    void startVoice({
      lang,
      onText: (text) => {
        const next = typed ? `${typed} ${text}` : text;
        setAskedByVoice(true);
        onChange(next);
      },
      onEnd: () => {
        session.current = null;
        setRecording(false);
      },
      onWorking: () => notify.loading({ content: t('working'), duration: 2, key: 'voice' }),
      // The first time only: the language pack downloads while they speak; then it says it's listening again.
      onPreparing: (done, total) =>
        done >= total
          ? notify.info({ content: t('listening'), duration: 2, key: 'voice' })
          : notify.loading({
            content: t('preparing', { done: Math.round(done / 1e6), total: Math.max(1, Math.round(total / 1e6)) }),
            key: 'voice',
          }),
      onError: (problem) => {
        setRecording(false);
        notify.destroy('voice');
        const message = t(problem);
        if (onProblem) onProblem(problem, message);
        else notify.warning(message);
      },
    }, { server }).then((s) => {
      session.current = s;
      if (stopRequested.current) s?.stop();
    });
  }, [lang, onChange, onProblem, server, t, value]);

  const toggle = useCallback(() => (recording ? stop() : start()), [recording, start, stop]);

  useEffect(() => () => {
    stopRequested.current = true;
    session.current?.stop();
  }, []);

  /** Call when the box is sent: whether this question was spoken (and so its reply should be read back). */
  const consumeAskedByVoice = useCallback(() => {
    const was = askedByVoice;
    setAskedByVoice(false);
    return was;
  }, [askedByVoice]);

  return { recording, toggle, stop, lang, askedByVoice, consumeAskedByVoice };
}

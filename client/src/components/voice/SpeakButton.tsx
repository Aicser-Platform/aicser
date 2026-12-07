'use client';

/** Read an answer aloud, or stop it (speech.ts: the install's voice first, then the browser's). */
import { Loader2, Square, Volume2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { notify } from '@/lib/ui/notify';
import { speak, stopSpeaking, useSpeaking } from '@/lib/voice/speech';
import { speechLang } from '@/lib/voice/useVoiceInput';

/** Toggle reading ``text`` as ``id``; tells the person when neither voice can read it. */
export function useSpeakToggle(server = true) {
  const t = useTranslations('voice');
  const lang = speechLang(useLocale());
  const now = useSpeaking();
  const toggle = (id: string, text: string) => {
    if (now.id === id) {
      stopSpeaking();
      return;
    }
    void speak(id, text, { lang, server }).then((r) => {
      if (r === 'unavailable') notify.warning(t('speak_unavailable'));
    });
  };
  return { speakingId: now.id, loading: now.loading, toggle, label: (id: string) => (now.id === id ? t('stop_speaking') : t('speak')) };
}

export function SpeakButton({ id, text, server = true, className }: { id: string; text: string; server?: boolean; className?: string }) {
  const s = useSpeakToggle(server);
  const on = s.speakingId === id;
  return (
    <Button type="button" variant="ghost" size="icon-xs" aria-pressed={on} aria-label={s.label(id)} title={s.label(id)}
      className={className} disabled={!text.trim()} onClick={() => s.toggle(id, text)}>
      {on && s.loading ? <Loader2 className="animate-spin" /> : on ? <Square className="fill-current" /> : <Volume2 />}
    </Button>
  );
}

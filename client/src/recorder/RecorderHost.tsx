'use client';

/**
 * The screen recorder, mounted once above every page: setup dialog, floating controls, shortcuts, and what to do with a
 * recording that stopped before it was saved. Open it from anywhere with the window event "open-recorder".
 */
import React, { useCallback, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { confirm } from '@/components/aicser-ui/confirm';
import { notify } from '@/lib/ui/notify';
import { useProjectStore } from '@/stores/useProjectStore';
import { isAiFrontendEnabled } from '@/utils/aiAvailability';
import { fetchApi } from '@/utils/api';
import { clock, RecorderBar } from './RecorderBar';
import { RecorderDialog } from './RecorderDialog';
import { askedFor, useRecordingHandoff, type RecordFor } from './open';
import { useRecorder } from './store';
import { announceTab } from './tabs';
import type { RecordingInfo } from './types';

const EE = ['enterprise', 'ee'].includes((process.env.NEXT_PUBLIC_EDITION || '').toLowerCase());

export function RecorderHost() {
  const t = useTranslations('recorder');
  const router = useRouter();
  const projectId = useProjectStore((s) => s.currentProject?.id ?? null);
  const phase = useRecorder((s) => s.phase);
  const { setOpen, start, stop, discard, load } = useRecorder.getState();

  useEffect(announceTab, []);

  useEffect(() => {
    load();
    const openFor = (target: RecordFor | null) => {
      if (useRecorder.getState().phase !== 'idle') return;
      useRecordingHandoff.setState({ target });
      setOpen(true);
    };
    const open = (e?: Event) => {
      askedFor();
      openFor((e as CustomEvent<RecordFor | null> | undefined)?.detail ?? null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      const { phase: now, engine } = useRecorder.getState();
      if (e.code === 'KeyR' && now === 'idle') open();
      else if (e.code === 'KeyP' && now === 'recording') engine?.pause();
      else if (e.code === 'KeyP' && now === 'paused') engine?.resume();
      else if (e.code === 'KeyM' && (now === 'recording' || now === 'paused')) engine?.mark();
      else if (e.code === 'KeyZ' && now === 'recording') engine?.toggleZoom();
      else if (e.code === 'KeyS' && (now === 'recording' || now === 'paused')) window.dispatchEvent(new CustomEvent('aicser:recorder-stop'));
      else return;
      e.preventDefault();
    };
    const early = askedFor();
    if (early !== false) openFor(early);
    window.addEventListener('open-recorder', open);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('open-recorder', open);
      window.removeEventListener('keydown', onKey);
    };
  }, [load, setOpen]);

  const onStop = useCallback(async () => {
    const { options } = useRecorder.getState();
    try {
      const made = await stop();
      if (!made) return;
      const target = useRecordingHandoff.getState().target;
      if (target) {
        // Made for a message: it goes back into that message, ready to send, rather than to its own page.
        useRecordingHandoff.setState({ target: null, made: { key: target.key, id: made.id, title: made.title } });
        if (`${window.location.pathname}${window.location.search}` !== target.back) router.push(target.back);
        return;
      }
      const { outcome, source, transcript } = options;
      const guide = source !== 'camera' && outcome !== 'video' && made.steps.length > 0;
      // The page makes the guide by itself, once the voice has been read.
      router.push(`/recordings/${made.id}${guide ? `?guide=${transcript ? 'ai' : 'steps'}${outcome === 'guide' ? '&open=1' : ''}` : ''}`);
    } catch {
      notify.error(t('save_failed'));
    }
  }, [router, stop, t]);

  useEffect(() => {
    const end = () => void onStop();
    window.addEventListener('aicser:recorder-stop', end);
    return () => window.removeEventListener('aicser:recorder-stop', end);
  }, [onStop]);

  // Closing the page would lose the last seconds: the browser asks first.
  useEffect(() => {
    if (phase === 'idle') return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [phase]);

  // One that stopped early (a crash, a closed tab): what arrived can still be kept.
  useEffect(() => {
    let live = true;
    // After the page has loaded: this check is never urgent, and a page's own data comes first.
    const timer = window.setTimeout(() => void fetchApi<{ items: RecordingInfo[] }>('recordings?unfinished=true')
      .then(({ items }) => {
        const mine = useRecorder.getState().engine?.id;
        const lost = items.find((r) => r.id !== mine && r.size > 0 && Date.now() - Date.parse(r.created_at ?? '') > 60_000);
        if (!live || !lost) return;
        let ms = 0;
        try {
          ms = Number(localStorage.getItem(`aicser_recording_${lost.id}`)) || 0;
        } catch {
          // length unknown
        }
        if (!ms) return; // made on another device: it is kept there
        toast(t('unfinished', { length: clock(ms) }), {
          duration: 30_000,
          action: {
            label: t('unfinished_save'),
            onClick: () => {
              void fetchApi(`recordings/${lost.id}/finish`, { method: 'POST', body: JSON.stringify({ duration_ms: ms, transcribe: true }) })
                .then(() => {
                  localStorage.removeItem(`aicser_recording_${lost.id}`);
                  router.push(`/recordings/${lost.id}`);
                })
                .catch(() => notify.error(t('save_failed')));
            },
          },
          cancel: {
            label: t('discard'),
            onClick: () => {
              localStorage.removeItem(`aicser_recording_${lost.id}`);
              void fetchApi(`recordings/${lost.id}`, { method: 'DELETE' }).catch(() => undefined);
            },
          },
        });
      })
      .catch(() => undefined), 5000);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [router, t]);

  const begin = (title: string) => {
    start(title, projectId ? String(projectId) : null, (kind, name) => t(kind === 'fill' ? 'step_fill' : 'step_click', { name })).catch((error: unknown) => {
      const name = error instanceof DOMException ? error.name : '';
      if (name === 'NotAllowedError') notify.info(t('not_allowed'));
      else if (name === 'NotFoundError') notify.error(t('no_device'));
      else notify.error(error instanceof Error && error.message ? error.message : t('start_failed'));
    });
  };

  const askDiscard = async () => {
    const engine = useRecorder.getState().engine;
    engine?.pause();
    if (await confirm({ title: t('discard_title'), okText: t('discard'), cancelText: t('keep_recording'), danger: true })) await discard();
    else engine?.resume();
  };

  return (
    <>
      <RecorderDialog aiAvailable={EE && isAiFrontendEnabled()} onStart={begin} />
      <RecorderBar onStop={() => void onStop()} onDiscard={() => void askDiscard()} />
    </>
  );
}

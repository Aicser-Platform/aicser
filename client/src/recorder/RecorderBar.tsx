'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { Camera, CameraOff, Crop, Flag, Mic, MicOff, Pause, PictureInPicture2, Play, Square, Trash2 } from 'lucide-react';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/aicser-ui/popover';
import { Spinner } from '@/components/aicser-ui/spinner';
import { cn } from '@/lib/ui/utils';
import { BoxEditor } from './BoxEditor';
import { useRecorder } from './store';
import type { Box } from './types';

export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  return s >= 3600 ? `${Math.floor(s / 3600)}:${two(Math.floor((s % 3600) / 60))}:${two(s % 60)}` : `${Math.floor(s / 60)}:${two(s % 60)}`;
}

function useElapsed(): number {
  const engine = useRecorder((s) => s.engine);
  const [ms, setMs] = useState(0);
  useEffect(() => {
    if (!engine) return;
    const timer = window.setInterval(() => setMs(engine.elapsed()), 250);
    return () => window.clearInterval(timer);
  }, [engine]);
  return ms;
}

type PipApi = { requestWindow: (o: { width: number; height: number }) => Promise<Window> };

/** The controls in their own small window, above every other one (Chrome, Edge), so they follow to whatever is recorded. */
function usePopOut(): { body: HTMLElement | null; canPop: boolean; pop: () => void } {
  const [body, setBody] = useState<HTMLElement | null>(null);
  const win = useRef<Window | null>(null);
  const api = typeof window === 'undefined' ? undefined : (window as unknown as { documentPictureInPicture?: PipApi }).documentPictureInPicture;
  const pop = useCallback(() => {
    if (!api) return;
    void api.requestWindow({ width: 420, height: 72 }).then((w) => {
      win.current = w;
      for (const sheet of Array.from(document.styleSheets)) {
        try {
          const style = w.document.createElement('style');
          style.textContent = Array.from(sheet.cssRules).map((r) => r.cssText).join('\n');
          w.document.head.appendChild(style);
        } catch {
          if (sheet.href) {
            const link = w.document.createElement('link');
            link.rel = 'stylesheet';
            link.href = sheet.href;
            w.document.head.appendChild(link);
          }
        }
      }
      w.document.documentElement.className = document.documentElement.className;
      w.document.documentElement.dataset.theme = document.documentElement.dataset.theme ?? '';
      w.document.body.style.margin = '0';
      w.addEventListener('pagehide', () => setBody(null));
      setBody(w.document.body);
    }).catch(() => undefined);
  }, [api]);
  useEffect(() => () => win.current?.close(), []);
  return { body, canPop: Boolean(api), pop };
}

function Controls({ popped, onPop, onStop, onDiscard }: { popped: boolean; onPop?: () => void; onStop: () => void; onDiscard: () => void }) {
  const t = useTranslations('recorder');
  const { phase, mic, cameraShown, options, level, steps, engine, problem, toggleMic, toggleCamera } = useRecorder();
  const ms = useElapsed();
  const [note, setNote] = useState('');
  const [marking, setMarking] = useState(false);
  const [area, setArea] = useState<Box | null | false>(false); // false: not choosing
  const saving = phase === 'saving';
  const mark = (box: Box | null = null) => {
    // The overlay is taken away first, so it isn't in the picture.
    window.setTimeout(() => engine?.mark(note.trim(), box), box ? 120 : 0);
    setArea(false);
    setNote('');
    setMarking(false);
  };
  return (
    <div className="flex items-center gap-1" role="toolbar" aria-label={t('controls')}>
      {area !== false ? createPortal(
        <div data-recorder className="fixed inset-0 z-[1150]">
          <AicserUi>
            <BoxEditor box={area} onChange={setArea} label={t('area')} className="fixed inset-0" />
            <div className="fixed bottom-6 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-full border bg-background px-3 py-1.5 text-sm text-foreground shadow-lg">
              <span className="text-muted-foreground">{t('area_hint')}</span>
              <Button size="sm" variant="ghost" onClick={() => setArea(false)}>{t('cancel')}</Button>
              <Button size="sm" disabled={!area} onClick={() => area && mark(area)}>{t('mark_add')}</Button>
            </div>
          </AicserUi>
        </div>,
        document.body,
      ) : null}
      <span className="flex items-center gap-2 px-2 text-sm font-medium tabular-nums">
        <span className={cn('size-2.5 rounded-full', phase === 'recording' ? 'animate-pulse bg-red-500' : 'bg-muted-foreground')} aria-hidden />
        <span aria-live="off">{clock(ms)}</span>
        <span className="sr-only">{t(`phase_${phase}` as never)}</span>
      </span>
      {saving ? (
        <span className="flex items-center gap-2 pr-3 text-sm text-muted-foreground"><Spinner className="size-4" />{t('saving')}</span>
      ) : (
        <>
          <Button size="icon-sm" variant="ghost" onClick={() => (phase === 'paused' ? engine?.resume() : engine?.pause())} aria-label={phase === 'paused' ? t('resume') : t('pause')} title={phase === 'paused' ? t('resume') : t('pause')}>
            {phase === 'paused' ? <Play /> : <Pause />}
          </Button>
          {popped ? (
            <Button size="icon-sm" variant="ghost" onClick={() => mark()} aria-label={t('mark')} title={t('mark')}><Flag /></Button>
          ) : (
            <Popover open={marking} onOpenChange={setMarking}>
              <PopoverTrigger asChild>
                <Button size="icon-sm" variant="ghost" className="relative" aria-label={t('mark')} title={t('mark')}>
                  <Flag />
                  {steps ? <span className="absolute -right-0.5 -top-0.5 min-w-3.5 rounded-full bg-primary px-0.5 text-[9px] leading-3.5 text-primary-foreground">{steps}</span> : null}
                </Button>
              </PopoverTrigger>
              <PopoverContent side="top" data-recorder>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    mark();
                  }}
                >
                  <Input autoFocus value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder={t('mark_placeholder')} aria-label={t('mark_placeholder')} />
                  {engine?.filmsThisTab ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      aria-label={t('area')}
                      title={t('area')}
                      onClick={() => {
                        setMarking(false);
                        setArea(null);
                      }}
                    >
                      <Crop />
                    </Button>
                  ) : null}
                  <Button type="submit">{t('mark_add')}</Button>
                </form>
              </PopoverContent>
            </Popover>
          )}
          {engine?.hasMic ? (
            <Button size="icon-sm" variant="ghost" onClick={toggleMic} aria-pressed={mic} aria-label={mic ? t('mic_off') : t('mic_on')} title={mic ? t('mic_off') : t('mic_on')} className="relative overflow-hidden">
              {mic ? <span aria-hidden className="absolute inset-x-1 bottom-0.5 h-0.5 origin-left rounded bg-emerald-500" style={{ transform: `scaleX(${level})` }} /> : null}
              {mic ? <Mic /> : <MicOff />}
            </Button>
          ) : null}
          {options.camera && options.source !== 'camera' ? (
            <Button size="icon-sm" variant="ghost" onClick={toggleCamera} aria-pressed={cameraShown} aria-label={cameraShown ? t('camera_off') : t('camera_on')} title={cameraShown ? t('camera_off') : t('camera_on')}>
              {cameraShown ? <Camera /> : <CameraOff />}
            </Button>
          ) : null}
          {onPop ? (
            <Button size="icon-sm" variant="ghost" onClick={onPop} aria-label={t('pop_out')} title={t('pop_out')}><PictureInPicture2 /></Button>
          ) : null}
          <Button size="icon-sm" variant="ghost" className="text-destructive" onClick={onDiscard} aria-label={t('discard')} title={t('discard')}><Trash2 /></Button>
          <Button size="sm" variant="destructive" onClick={onStop}><Square className="fill-current" />{t('stop')}</Button>
        </>
      )}
      {problem === 'upload' ? <span className="px-2 text-xs text-destructive" role="alert">{t('problem_upload')}</span> : null}
    </div>
  );
}

/** The floating controls while recording; the countdown before. */
export function RecorderBar({ onStop, onDiscard }: { onStop: () => void; onDiscard: () => void }) {
  const t = useTranslations('recorder');
  const phase = useRecorder((s) => s.phase);
  const left = useRecorder((s) => s.countdown);
  const { body, canPop, pop } = usePopOut();
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);

  if (phase === 'idle' || phase === 'starting') return null;
  if (phase === 'countdown') {
    return createPortal(
      <div data-recorder className="pointer-events-none fixed inset-0 z-[1200] flex items-center justify-center bg-black/30" role="status">
        <span className="text-8xl font-semibold text-white tabular-nums">{left}</span>
      </div>,
      document.body,
    );
  }
  if (body) return createPortal(<div data-recorder><AicserUi><div className="flex h-[72px] items-center justify-center bg-background text-foreground"><Controls popped onStop={onStop} onDiscard={onDiscard} /></div></AicserUi></div>, body);
  return createPortal(
    <div data-recorder>
      <AicserUi>
        <div
          ref={box}
          className={cn('fixed z-[1100] flex cursor-grab touch-none items-center rounded-full border bg-background p-1 text-foreground shadow-lg active:cursor-grabbing', !at && 'left-1/2 top-14 -translate-x-1/2')}
          style={at ? { left: at.x, top: at.y } : undefined}
          aria-label={t('controls')}
          onPointerDown={(e) => {
            if ((e.target as Element).closest('button,input')) return;
            const r = box.current?.getBoundingClientRect();
            if (!r) return;
            drag.current = { dx: e.clientX - r.left, dy: e.clientY - r.top };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!drag.current || !box.current) return;
            const { offsetWidth: w, offsetHeight: h } = box.current;
            setAt({
              x: Math.min(window.innerWidth - w - 4, Math.max(4, e.clientX - drag.current.dx)),
              y: Math.min(window.innerHeight - h - 4, Math.max(4, e.clientY - drag.current.dy)),
            });
          }}
          onPointerUp={() => { drag.current = null; }}
        >
          <Controls popped={false} onPop={canPop ? pop : undefined} onStop={onStop} onDiscard={onDiscard} />
        </div>
      </AicserUi>
    </div>,
    document.body,
  );
}

'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Button } from '@/components/aicser-ui/button';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Switch } from '@/components/aicser-ui/switch';
import { cn } from '@/lib/ui/utils';
import { shaped, SHAPES, type Shape } from './areas';
import { BoxEditor } from './BoxEditor';
import { useRecorder } from './store';
import { Swatches } from './Swatches';
import type { Box } from './types';

/** Before the countdown: what is shared, and a box to draw, move and resize around the part to record. */
export function AreaStage({ onStart, onCancel }: { onStart: (area: Box | null) => void; onCancel: () => void }) {
  const t = useTranslations('recorder');
  const engine = useRecorder((s) => s.engine);
  const lastArea = useRecorder((s) => s.lastArea);
  const [area, setArea] = useState<Box | null>(lastArea);
  const [shape, setShape] = useState<Shape>(lastArea ? 'free' : 'whole');
  const [ratio, setRatio] = useState(16 / 9);
  const video = useRef<HTMLVideoElement | null>(null);
  const start = useRef<HTMLButtonElement>(null);
  const here = engine?.filmsThisTab ?? false;
  const tracked = engine?.seesClicks ?? false;
  const options = useRecorder((s) => s.options);
  const setOptions = useRecorder((s) => s.setOptions);

  const show = useCallback((el: HTMLVideoElement | null) => {
    video.current = el;
    if (el && engine?.preview) el.srcObject = engine.preview;
  }, [engine]);
  useEffect(() => start.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const pick = (next: Shape) => {
    setShape(next);
    const w = here ? window.innerWidth : video.current?.videoWidth || 16;
    const h = here ? window.innerHeight : video.current?.videoHeight || 9;
    setArea(shaped(next, w, h));
  };
  const change = (box: Box) => {
    setArea(box);
    setShape('free');
  };
  const bar = (
    <div className={cn('flex max-w-full flex-wrap items-center justify-center gap-2 rounded-xl border bg-background px-3 py-2 text-foreground shadow-lg', here && 'fixed bottom-6 left-1/2 z-10 w-max -translate-x-1/2')}>
      <Segmented<Shape>
        label={t('area')}
        size="sm"
        value={shape}
        onChange={pick}
        options={SHAPES.map((s) => ({ value: s, label: s === 'whole' ? t('area_whole') : s === 'free' ? t('area_free') : s }))}
      />
      <Swatches label={t('backdrop')} value={options.backdrop} onChange={(backdrop) => setOptions({ backdrop })} />
      {tracked ? (
        <label className="flex items-center gap-1.5 text-sm">
          <Switch checked={options.zoomClicks} onCheckedChange={(zoomClicks) => setOptions({ zoomClicks })} aria-label={t('zoom_clicks')} />
          {t('zoom_clicks')}
        </label>
      ) : null}
      <Button size="sm" variant="ghost" onClick={onCancel}>{t('cancel')}</Button>
      <Button ref={start} size="sm" onClick={() => onStart(area)}>
        <span className="size-2.5 rounded-full bg-red-500" aria-hidden />
        {t('start')}
      </Button>
    </div>
  );

  return (
    <div data-recorder role="dialog" aria-modal="true" aria-label={t('area')} className={cn('fixed inset-0 z-[1150]', !here && 'bg-black/70')}>
      <AicserUi>
        {here ? (
          <>
            <BoxEditor box={area} onChange={change} label={t('area')} className="fixed inset-0" />
            {bar}
          </>
        ) : (
          <div className="fixed inset-0 flex flex-col items-center justify-center gap-4 p-4">
            <div className="max-h-[78vh] overflow-hidden rounded-lg bg-black" style={{ aspectRatio: ratio, width: `min(92vw, ${78 * ratio}vh)` }}>
              <BoxEditor box={area} onChange={change} label={t('area')} className="size-full">
                <video
                  ref={show}
                  autoPlay
                  muted
                  playsInline
                  aria-hidden
                  className="pointer-events-none size-full"
                  onLoadedMetadata={(e) => setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight || 16 / 9)}
                  onResize={(e) => setRatio(e.currentTarget.videoWidth / e.currentTarget.videoHeight || 16 / 9)}
                />
              </BoxEditor>
            </div>
            {bar}
          </div>
        )}
      </AicserUi>
    </div>
  );
}

/** The edge of the recorded part of this tab, just outside it: seen, never recorded. */
export function AreaEdge({ area }: { area: Box }) {
  const edge = (from: number, size: number) => ({ from: `calc(${from * 100}% - 3px)`, size: `calc(${size * 100}% + 6px)` });
  const x = edge(area.x, area.w);
  const y = edge(area.y, area.h);
  return <div data-recorder aria-hidden className="pointer-events-none fixed z-[1090] rounded-sm border-2 border-dashed border-red-500" style={{ left: x.from, top: y.from, width: x.size, height: y.size }} />;
}

'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AppWindow, MonitorUp, Video } from 'lucide-react';
import { Alert } from '@/components/aicser-ui/alert';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Segmented } from '@/components/aicser-ui/segmented';
import { Switch } from '@/components/aicser-ui/switch';
import { cn } from '@/lib/ui/utils';
import { withBackground } from './camera';
import { recordingSupported, screenSupported } from './engine';
import { useRecorder } from './store';
import { Swatches } from './Swatches';
import type { CameraShape, Outcome, RecorderOptions } from './types';

type Device = { id: string; label: string };

function useDevices(open: boolean): { mics: Device[]; cameras: Device[] } {
  const [devices, setDevices] = useState<{ mics: Device[]; cameras: Device[] }>({ mics: [], cameras: [] });
  useEffect(() => {
    if (!open || !navigator.mediaDevices?.enumerateDevices) return;
    let live = true;
    const read = async () => {
      const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      const of = (kind: MediaDeviceKind) => all.filter((d) => d.kind === kind && d.deviceId).map((d, i) => ({ id: d.deviceId, label: d.label || `${i + 1}` }));
      if (live) setDevices({ mics: of('audioinput'), cameras: of('videoinput') });
    };
    void read();
    navigator.mediaDevices.addEventListener('devicechange', read);
    return () => {
      live = false;
      navigator.mediaDevices.removeEventListener('devicechange', read);
    };
  }, [open]);
  return devices;
}

const SHAPES: { value: CameraShape; className: string }[] = [
  { value: 'circle', className: 'size-3.5 rounded-full' },
  { value: 'rounded', className: 'size-3.5 rounded' },
  { value: 'square', className: 'size-3.5' },
  { value: 'wide', className: 'h-3 w-5 rounded-sm' },
  { value: 'tall', className: 'h-4 w-3 rounded-sm' },
];
const SHAPE_CLASS: Record<CameraShape, string> = {
  circle: 'size-24 rounded-full',
  rounded: 'size-24 rounded-2xl',
  square: 'size-24',
  wide: 'h-20 w-32 rounded-xl',
  tall: 'h-28 w-20 rounded-xl',
};

function CameraPreview({ id, shape, background }: { id: string | null; shape: CameraShape; background: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const ends: (() => void)[] = [];
    let live = true;
    const run = async () => {
      const stream = await navigator.mediaDevices.getUserMedia({ video: id ? { deviceId: { ideal: id } } : true });
      ends.push(() => stream.getTracks().forEach((t) => t.stop()));
      if (live) {
        if (ref.current) ref.current.srcObject = stream;
        const view = await withBackground(stream.getVideoTracks()[0], background);
        ends.push(view.stop);
        if (live && ref.current) ref.current.srcObject = new MediaStream([view.track]);
      }
      if (!live) ends.forEach((end) => end());
    };
    run().catch(() => undefined);
    return () => {
      live = false;
      ends.forEach((end) => end());
    };
  }, [id, background]);
  return <video ref={ref} autoPlay muted playsInline className={cn('shrink-0 -scale-x-100 bg-muted object-cover', SHAPE_CLASS[shape])} />;
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="text-sm">{label}</div>
        {hint ? <p className="m-0 text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** What to record, with whom heard and seen. Remembered for next time. */
export function RecorderDialog({ aiAvailable, onStart }: { aiAvailable: boolean; onStart: (title: string) => void }) {
  const t = useTranslations('recorder');
  const open = useRecorder((s) => s.open);
  const setOpen = useRecorder((s) => s.setOpen);
  const o = useRecorder((s) => s.options);
  const set = useRecorder((s) => s.setOptions);
  const bubble = useRecorder((s) => s.bubble);
  const setBubble = useRecorder((s) => s.setBubble);
  const [title, setTitle] = useState('');
  const { mics, cameras } = useDevices(open);
  const source = screenSupported() ? o.source : 'camera';
  const camera = o.camera || source === 'camera';

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md" data-recorder>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('subtitle')}</DialogDescription>
        </DialogHeader>
        {!recordingSupported() ? (
          <Alert variant="warning" title={t('unsupported')} />
        ) : (
          <form
            id="recorder-form"
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              onStart(title.trim());
              setTitle('');
            }}
          >
            <Segmented<RecorderOptions['source']>
              label={t('source')}
              className="w-full"
              value={source}
              onChange={(v) => set({ source: v })}
              options={[
                { value: 'screen', disabled: !screenSupported(), label: <span className="flex items-center gap-1.5"><MonitorUp className="size-4" />{t('source_screen')}</span> },
                { value: 'tab', disabled: !screenSupported(), label: <span className="flex items-center gap-1.5"><AppWindow className="size-4" />{t('source_tab')}</span> },
                { value: 'camera', label: <span className="flex items-center gap-1.5"><Video className="size-4" />{t('source_camera')}</span> },
              ]}
            />
            {source !== 'camera' ? (
              <div className="flex flex-col gap-1">
                <Segmented<Outcome>
                  label={t('outcome')}
                  className="w-full"
                  value={o.outcome}
                  onChange={(outcome) => set({ outcome })}
                  options={(['video', 'guide', 'both'] as const).map((v) => ({ value: v, label: t(`outcome_${v}`) }))}
                />
                {o.outcome === 'video' ? null : <p className="m-0 text-xs text-muted-foreground">{t(source === 'tab' ? 'outcome_hint_tab' : 'outcome_hint')}</p>}
              </div>
            ) : null}
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t('name_placeholder')} aria-label={t('name_placeholder')} maxLength={200} />
            <Row label={t('mic')}>
              <div className="flex min-w-0 items-center gap-2">
                {o.mic && mics.length > 1 ? (
                  <NativeSelect size="sm" className="max-w-44" aria-label={t('mic')} value={o.micId ?? ''} onChange={(e) => set({ micId: e.target.value || null })}>
                    <NativeSelectOption value="">{t('device_default')}</NativeSelectOption>
                    {mics.map((d) => <NativeSelectOption key={d.id} value={d.id}>{d.label}</NativeSelectOption>)}
                  </NativeSelect>
                ) : null}
                <Switch checked={o.mic} onCheckedChange={(mic) => set({ mic })} aria-label={t('mic')} />
              </div>
            </Row>
            {source !== 'camera' ? (
              <>
                <Row label={t('camera')}>
                  <div className="flex min-w-0 items-center gap-2">
                    {o.camera && cameras.length > 1 ? (
                      <NativeSelect size="sm" className="max-w-44" aria-label={t('camera')} value={o.cameraId ?? ''} onChange={(e) => set({ cameraId: e.target.value || null })}>
                        <NativeSelectOption value="">{t('device_default')}</NativeSelectOption>
                        {cameras.map((d) => <NativeSelectOption key={d.id} value={d.id}>{d.label}</NativeSelectOption>)}
                      </NativeSelect>
                    ) : null}
                    <Switch checked={o.camera} onCheckedChange={(on) => set({ camera: on })} aria-label={t('camera')} />
                  </div>
                </Row>
                <Row label={t('system_audio')}>
                  <Switch checked={o.systemAudio} onCheckedChange={(systemAudio) => set({ systemAudio })} aria-label={t('system_audio')} />
                </Row>
              </>
            ) : null}
            {camera && open ? (
              <div className="flex items-center gap-3 rounded-lg border p-2.5">
                <CameraPreview id={o.cameraId} shape={source === 'camera' ? 'wide' : bubble.shape} background={o.cameraBackground} />
                <div className="flex min-w-0 flex-1 flex-col gap-2">
                  <Swatches camera label={t('camera_background')} value={o.cameraBackground} onChange={(cameraBackground) => set({ cameraBackground })} />
                  {source !== 'camera' ? (
                    <>
                    <Segmented label={t('camera_shape')} size="sm" value={bubble.shape} onChange={(shape) => setBubble({ shape })} options={SHAPES.map(({ value, className }) => ({ value, label: <span role="img" aria-label={t(`shape_${value}`)} title={t(`shape_${value}`)} className={cn('block border-2 border-current', className)} /> }))} />
                    <Segmented label={t('bubble_place')} size="sm" value={bubble.corner} onChange={(corner) => setBubble({ corner })} options={(['tl', 'tr', 'bl', 'br'] as const).map((c) => ({ value: c, label: t(`corner_${c}`) }))} />
                    <Segmented label={t('bubble_size')} size="sm" value={bubble.size} onChange={(size) => setBubble({ size })} options={(['s', 'm', 'l'] as const).map((c) => ({ value: c, label: t(`size_${c}`) }))} />
                    </>
                  ) : null}
                </div>
              </div>
            ) : null}
            {aiAvailable && o.mic ? (
              <Row label={t('transcript')} hint={t('transcript_hint')}>
                <Switch checked={o.transcript} onCheckedChange={(transcript) => set({ transcript })} aria-label={t('transcript')} />
              </Row>
            ) : null}
            <div className="grid grid-cols-2 gap-3">
              <NativeSelect className="w-full" aria-label={t('quality')} value={String(o.height)} onChange={(e) => set({ height: Number(e.target.value) as RecorderOptions['height'] })}>
                <NativeSelectOption value="720">720p</NativeSelectOption>
                <NativeSelectOption value="1080">1080p</NativeSelectOption>
                <NativeSelectOption value="0">{t('quality_best')}</NativeSelectOption>
              </NativeSelect>
              <NativeSelect className="w-full" aria-label={t('smoothness')} value={String(o.fps)} onChange={(e) => set({ fps: Number(e.target.value) as RecorderOptions['fps'] })}>
                {[15, 30, 60].map((f) => <NativeSelectOption key={f} value={String(f)}>{t('fps', { fps: f })}</NativeSelectOption>)}
              </NativeSelect>
            </div>
            <Row label={t('countdown')}>
              <Switch checked={o.countdown} onCheckedChange={(countdown) => set({ countdown })} aria-label={t('countdown')} />
            </Row>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>{t('cancel')}</Button>
          <Button type="submit" form="recorder-form" disabled={!recordingSupported()}>
            <span className="size-2.5 rounded-full bg-red-500" aria-hidden />
            {t('start')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

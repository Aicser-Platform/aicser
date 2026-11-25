'use client';

/** One recording: watch it, cut it, read what was said, edit its steps, and turn it into a step-by-step document. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Captions, Crop, Download, FileText, Pause, Play, Scissors, Sparkles, Trash2, X } from 'lucide-react';
import { DashboardPageShell } from '@/components/layout/DashboardPageShell';
import { PageLoading } from '@/components/ui/AppLoadingIndicator';
import { AicserUi } from '@/components/aicser-ui/scope';
import { Alert } from '@/components/aicser-ui/alert';
import { Badge } from '@/components/aicser-ui/badge';
import { Button } from '@/components/aicser-ui/button';
import { confirm } from '@/components/aicser-ui/confirm';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Empty } from '@/components/aicser-ui/empty';
import { Input } from '@/components/aicser-ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/aicser-ui/native-select';
import { Spinner } from '@/components/aicser-ui/spinner';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/aicser-ui/tabs';
import { Textarea } from '@/components/aicser-ui/textarea';
import { cn } from '@/lib/ui/utils';
import { notify } from '@/lib/ui/notify';
import { BoxEditor, Cropped } from '@/recorder/BoxEditor';
import { clock } from '@/recorder/RecorderBar';
import type { Box, RecordingDetail, Step } from '@/recorder/types';
import { fetchApi } from '@/utils/api';
import { addCut, silences, skipTo, vtt, watchable, type Cut } from './cuts';

const SPEEDS = [0.75, 1, 1.25, 1.5, 2];

export function RecordingPage({ id }: { id: string }) {
  const t = useTranslations('recorder');
  const router = useRouter();
  const [rec, setRec] = useState<RecordingDetail | null>(null);
  const [missing, setMissing] = useState(false);
  const [title, setTitle] = useState('');
  const [ms, setMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [captions, setCaptions] = useState(false);
  const [cutFrom, setCutFrom] = useState<number | null>(null);
  const [making, setMaking] = useState<'choose' | 'steps' | 'ai' | null>(null);
  const [instructions, setInstructions] = useState('');
  const video = useRef<HTMLVideoElement>(null);
  const params = useSearchParams();
  const guide = useRef<{ ai: boolean; open: boolean } | null>(params?.get('guide') ? { ai: params.get('guide') === 'ai', open: params.get('open') === '1' } : null);
  const [late, setLate] = useState(false); // the voice takes too long: the guide is made without it
  useEffect(() => {
    const timer = window.setTimeout(() => setLate(true), 5 * 60_000);
    return () => window.clearTimeout(timer);
  }, []);
  const [guiding, setGuiding] = useState(guide.current !== null);

  const load = useCallback(async () => {
    try {
      const out = await fetchApi<RecordingDetail>(`recordings/${id}`);
      setRec(out);
      setTitle((now) => now || out.title);
    } catch {
      setMissing(true);
    }
  }, [id]);
  useEffect(() => {
    void load();
  }, [load]);
  const waiting = rec?.transcript?.status === 'waiting';
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), 4000);
    return () => window.clearInterval(timer);
  }, [waiting, load]);

  // Recorded for a guide: it is made once the voice has been read, with AI when it is on, else from the steps.
  useEffect(() => {
    const wanted = guide.current;
    if (!wanted || !rec || (waiting && !late) || rec.status !== 'ready') return;
    guide.current = null;
    router.replace(`/recordings/${id}`);
    const write = (ai: boolean) => fetchApi<{ url: string }>(`recordings/${id}/document`, { method: 'POST', body: JSON.stringify({ ai, instructions: '' }) });
    const ai = wanted.ai && rec.ai_on;
    write(ai)
      .catch((error: unknown) => {
        if (ai) return write(false);
        throw error;
      })
      .then((out) => {
        if (wanted.open) router.push(out.url);
        else void load();
      })
      .catch(() => notify.error(t('document_failed')))
      .finally(() => setGuiding(false));
  }, [rec, waiting, late, id, router, load, t]);

  const cuts = useMemo<Cut[]>(() => rec?.cuts ?? [], [rec]);
  const total = rec?.duration_ms || 1;
  const segments = useMemo(() => rec?.transcript?.segments ?? [], [rec]);
  const captionUrl = useMemo(() => (segments.length ? URL.createObjectURL(new Blob([vtt(segments)], { type: 'text/vtt' })) : null), [segments]);
  useEffect(() => () => { if (captionUrl) URL.revokeObjectURL(captionUrl); }, [captionUrl]);

  const save = async (patch: Record<string, unknown>) => {
    try {
      setRec(await fetchApi<RecordingDetail>(`recordings/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }).then((r) => ({ ...r, ai_on: rec?.ai_on ?? false })));
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('save_failed'));
    }
  };

  const seek = (to: number) => {
    if (video.current) video.current.currentTime = to / 1000;
    setMs(to);
  };
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) void v.play();
    else v.pause();
  };
  const onTime = () => {
    const v = video.current;
    if (!v) return;
    const now = v.currentTime * 1000;
    const next = cutFrom === null ? skipTo(now, cuts) : null; // while choosing a cut, everything shows
    if (next !== null) {
      if (next >= total - 50) v.pause();
      else v.currentTime = next / 1000;
      return;
    }
    setMs(now);
  };

  const make = async (ai: boolean) => {
    setMaking(ai ? 'ai' : 'steps');
    try {
      const out = await fetchApi<{ url: string }>(`recordings/${id}/document`, { method: 'POST', body: JSON.stringify({ ai, instructions }) });
      router.push(out.url);
    } catch (error) {
      notify.error(error instanceof Error ? error.message : t('document_failed'));
      setMaking('choose');
    }
  };

  const remove = async () => {
    if (!(await confirm({ title: t('delete_title'), description: t('delete_body'), okText: t('delete'), cancelText: t('cancel'), danger: true }))) return;
    await fetchApi(`recordings/${id}`, { method: 'DELETE' });
    router.push('/drive');
    toast.success(t('deleted'), {
      action: { label: t('undo'), onClick: () => void fetchApi(`recordings/${id}/restore`, { method: 'POST' }).then(() => router.push(`/recordings/${id}`)) },
    });
  };

  if (missing) return <DashboardPageShell><Empty description={t('not_found')} /></DashboardPageShell>;
  if (!rec) return <PageLoading />;
  const mine = rec.is_owner;
  const steps = [...rec.steps].sort((a, b) => a.at_ms - b.at_ms);
  const ownSteps = steps.filter((s) => s.kind !== 'screen');

  return (
    <DashboardPageShell>
      <AicserUi>
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            {mine ? (
              <Input
                className="h-9 min-w-48 flex-1 border-transparent px-1 text-lg font-semibold shadow-none hover:border-input focus-visible:border-ring"
                value={title}
                maxLength={200}
                aria-label={t('name_placeholder')}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => title.trim() && title !== rec.title && void save({ title })}
                onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
              />
            ) : (
              <h1 className="m-0 min-w-0 flex-1 truncate text-lg font-semibold">{rec.title}</h1>
            )}
            {rec.source === 'agent' ? <Badge variant="outline">{t('by_agent')}</Badge> : null}
            {mine ? (
              <NativeSelect aria-label={t('who')} value={rec.visibility} onChange={(e) => void save({ visibility: e.target.value })}>
                <NativeSelectOption value="private">{t('who_private')}</NativeSelectOption>
                {rec.project_id ? <NativeSelectOption value="project">{t('who_project')}</NativeSelectOption> : null}
                <NativeSelectOption value="organization">{t('who_organization')}</NativeSelectOption>
              </NativeSelect>
            ) : null}
            <Button variant="outline" size="icon" asChild aria-label={t('download')} title={t('download')}>
              <a href={`/api/recordings/${id}/download`}><Download /></a>
            </Button>
            {mine ? (
              <Button variant="outline" size="icon" aria-label={t('delete')} title={t('delete')} onClick={() => void remove()}><Trash2 /></Button>
            ) : null}
            <Button disabled={guiding} onClick={() => setMaking('choose')}>{guiding ? <Spinner /> : <FileText />}{t(guiding ? 'guide_making' : 'make_document')}</Button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="flex min-w-0 flex-col gap-2">
              <video
                ref={video}
                src={`/api/recordings/${id}/media`}
                poster={rec.poster ? `/api/recordings/${id}/images/${rec.poster}` : undefined}
                className="aspect-video w-full rounded-lg bg-black"
                playsInline
                preload="metadata"
                onClick={toggle}
                onTimeUpdate={onTime}
                onPlay={() => setPlaying(true)}
                onPause={() => setPlaying(false)}
              >
                {captionUrl && captions ? <track kind="captions" src={captionUrl} default /> : null}
              </video>
              <Timeline total={total} ms={ms} cuts={cuts} cutFrom={cutFrom} steps={ownSteps} chapters={rec.ai?.chapters ?? []} onSeek={seek} label={t('position')} />
              <div className="flex flex-wrap items-center gap-2">
                <Button size="icon-sm" variant="ghost" onClick={toggle} aria-label={playing ? t('pause') : t('play')}>{playing ? <Pause /> : <Play />}</Button>
                <span className="text-sm tabular-nums text-muted-foreground">
                  {clock(ms)} / {clock(total)}
                  {cuts.length ? ` (${t('after_cuts', { length: clock(watchable(total, cuts)) })})` : ''}
                </span>
                <NativeSelect size="sm" aria-label={t('speed')} value={String(speed)} onChange={(e) => {
                  const next = Number(e.target.value);
                  setSpeed(next);
                  if (video.current) video.current.playbackRate = next;
                }}>
                  {SPEEDS.map((s) => <NativeSelectOption key={s} value={String(s)}>{s}×</NativeSelectOption>)}
                </NativeSelect>
                {captionUrl ? (
                  <Button size="icon-sm" variant={captions ? 'secondary' : 'ghost'} aria-pressed={captions} aria-label={t('captions')} title={t('captions')} onClick={() => setCaptions((on) => !on)}><Captions /></Button>
                ) : null}
                {mine ? (
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    {cutFrom === null ? (
                      <>
                        <Button size="sm" variant="ghost" disabled={ms < 200} onClick={() => void save({ cuts: addCut(cuts, 0, ms) })}>{t('start_here')}</Button>
                        <Button size="sm" variant="ghost" disabled={ms > total - 200} onClick={() => void save({ cuts: addCut(cuts, ms, total) })}>{t('end_here')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setCutFrom(ms)}><Scissors />{t('cut_from')}</Button>
                        {segments.length ? (
                          <Button size="sm" variant="ghost" onClick={() => {
                            const quiet = silences(segments, total);
                            if (!quiet.length) notify.info(t('no_silence'));
                            else void save({ cuts: quiet.reduce((all, [a, b]) => addCut(all, a, b), cuts) });
                          }}>{t('remove_silences')}</Button>
                        ) : null}
                      </>
                    ) : (
                      <>
                        <span className="text-sm text-muted-foreground">{t('cutting', { from: clock(Math.min(cutFrom, ms)), to: clock(Math.max(cutFrom, ms)) })}</span>
                        <Button size="sm" disabled={Math.abs(ms - cutFrom) < 200} onClick={() => {
                          void save({ cuts: addCut(cuts, cutFrom, ms) });
                          setCutFrom(null);
                        }}>{t('cut')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setCutFrom(null)}>{t('cancel')}</Button>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
              {mine && cuts.length ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {cuts.map(([a, b]) => (
                    <Badge key={`${a}-${b}`} variant="secondary" className="gap-1 pr-1">
                      <Scissors className="size-3" />{clock(a)}–{clock(b)}
                      <button type="button" className="rounded-full text-muted-foreground hover:text-foreground" aria-label={t('restore_cut', { from: clock(a), to: clock(b) })} onClick={() => void save({ cuts: cuts.filter((c) => c[0] !== a) })}>
                        <X className="size-3" />
                      </button>
                    </Badge>
                  ))}
                </div>
              ) : null}
            </div>

            <Tabs defaultValue={segments.length || waiting ? 'transcript' : 'steps'} className="min-w-0">
              <TabsList>
                <TabsTrigger value="steps">{t('tab_steps')}</TabsTrigger>
                <TabsTrigger value="transcript">{t('tab_transcript')}</TabsTrigger>
                {rec.ai?.summary ? <TabsTrigger value="summary">{t('tab_summary')}</TabsTrigger> : null}
              </TabsList>
              <TabsContent value="steps">
                {steps.length ? (
                  <StepList recordingId={id} steps={steps} editable={mine} onSeek={seek} onChange={(next) => void save({ steps: next.map((s) => ({ id: s.id, text: s.text, box: s.box ?? null })) })} />
                ) : <p className="m-0 py-4 text-sm text-muted-foreground">{t('no_steps')}</p>}
              </TabsContent>
              <TabsContent value="transcript">
                {waiting ? (
                  <p className="m-0 flex items-center gap-2 py-4 text-sm text-muted-foreground"><Spinner className="size-4" />{t('reading_voice')}</p>
                ) : segments.length ? (
                  <ol className="m-0 flex max-h-[60vh] list-none flex-col gap-1 overflow-y-auto p-0">
                    {segments.map((s) => (
                      <li key={s.at_ms}>
                        <button type="button" onClick={() => seek(s.at_ms)} className={cn('flex w-full gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted', ms >= s.at_ms && ms < s.end_ms && 'bg-muted')}>
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{clock(s.at_ms)}</span>
                          <span>{s.text}</span>
                        </button>
                      </li>
                    ))}
                  </ol>
                ) : rec.transcript?.status === 'failed' ? <Alert variant="warning" title={t('transcript_failed')} /> : (
                  <p className="m-0 py-4 text-sm text-muted-foreground">{t('no_transcript')}</p>
                )}
              </TabsContent>
              {rec.ai?.summary ? (
                <TabsContent value="summary">
                  <p className="m-0 text-sm">{rec.ai.summary}</p>
                  <ol className="m-0 mt-3 flex list-none flex-col p-0">
                    {(rec.ai.chapters ?? []).map((c) => (
                      <li key={c.at_ms}>
                        <button type="button" onClick={() => seek(c.at_ms)} className="flex w-full gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted">
                          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{clock(c.at_ms)}</span>{c.title}
                        </button>
                      </li>
                    ))}
                  </ol>
                </TabsContent>
              ) : null}
              {rec.documents.length ? (
                <div className="mt-3 flex flex-col gap-1 border-t pt-3">
                  {rec.documents.map((d) => (
                    <a key={d.file_id} href={`/docs/${d.file_id}`} className="flex items-center gap-2 truncate text-sm"><FileText className="size-4 shrink-0" />{d.title}</a>
                  ))}
                </div>
              ) : null}
            </Tabs>
          </div>
        </div>

        <Dialog open={making !== null} onOpenChange={(open) => !open && making === 'choose' && setMaking(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('make_document')}</DialogTitle>
              <DialogDescription>{t('make_hint')}</DialogDescription>
            </DialogHeader>
            {rec.ai_on ? (
              <Textarea rows={2} value={instructions} maxLength={1000} onChange={(e) => setInstructions(e.target.value)} placeholder={t('instructions_placeholder')} aria-label={t('instructions_placeholder')} disabled={making !== 'choose'} />
            ) : null}
            <DialogFooter>
              <Button variant={rec.ai_on ? 'outline' : 'default'} disabled={making !== 'choose' || !steps.length} onClick={() => void make(false)}>
                {making === 'steps' ? <Spinner /> : <FileText />}{t('from_steps')}
              </Button>
              {rec.ai_on ? (
                <Button disabled={making !== 'choose' || (!steps.length && !segments.length)} onClick={() => void make(true)}>
                  {making === 'ai' ? <Spinner /> : <Sparkles />}{t('with_ai')}
                </Button>
              ) : null}
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </AicserUi>
    </DashboardPageShell>
  );
}

function Timeline({ total, ms, cuts, cutFrom, steps, chapters, onSeek, label }: {
  total: number;
  ms: number;
  cuts: Cut[];
  cutFrom: number | null;
  steps: Step[];
  chapters: { at_ms: number; title: string }[];
  onSeek: (ms: number) => void;
  label: string;
}) {
  const pct = (v: number) => `${Math.min(100, Math.max(0, (v / total) * 100))}%`;
  const span = (a: number, b: number) => ({ left: pct(a), width: pct(b - a) });
  return (
    <div className="relative h-7">
      <div className="pointer-events-none absolute inset-x-0 top-2.5 h-2 overflow-hidden rounded-full bg-muted">
        <div className="h-full bg-primary" style={{ width: pct(ms) }} />
        {cuts.map(([a, b]) => <div key={a} className="absolute top-0 h-full bg-destructive/60" style={span(a, b)} />)}
        {cutFrom !== null ? <div className="absolute top-0 h-full bg-destructive/80" style={span(Math.min(cutFrom, ms), Math.max(cutFrom, ms))} /> : null}
      </div>
      {chapters.map((c) => <span key={`c${c.at_ms}`} title={c.title} className="pointer-events-none absolute top-1 h-5 w-0.5 bg-foreground/40" style={{ left: pct(c.at_ms) }} />)}
      {steps.map((s) => <span key={s.id} title={s.text} className="pointer-events-none absolute top-0 size-1.5 -translate-x-1/2 rounded-full bg-amber-500" style={{ left: pct(s.at_ms) }} />)}
      <input
        type="range"
        min={0}
        max={total}
        step={100}
        value={Math.min(ms, total)}
        aria-label={label}
        aria-valuetext={clock(ms)}
        onChange={(e) => onSeek(Number(e.target.value))}
        className="absolute inset-x-0 top-0 h-7 w-full cursor-pointer opacity-0 focus-visible:opacity-100"
      />
    </div>
  );
}

function StepList({ recordingId, steps, editable, onSeek, onChange }: { recordingId: string; steps: Step[]; editable: boolean; onSeek: (ms: number) => void; onChange: (steps: Step[]) => void }) {
  const t = useTranslations('recorder');
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [cropping, setCropping] = useState<Step | null>(null);
  const [box, setBox] = useState<Box | null>(null);
  useEffect(() => setBox(cropping?.box ?? null), [cropping]);
  return (
    <>
    <ol className="m-0 flex max-h-[60vh] list-none flex-col gap-2 overflow-y-auto p-0">
      {steps.map((s) => (
        <li key={s.id} className="flex items-start gap-2 rounded-lg border p-2">
          <button type="button" onClick={() => onSeek(s.at_ms)} className="shrink-0 overflow-hidden rounded-md border-0 bg-muted p-0" aria-label={t('go_to', { time: clock(s.at_ms) })}>
            {s.image ? (
              <Cropped src={`/api/recordings/${recordingId}/images/${s.image}`} box={s.box} className="h-14 w-24" />
            ) : <span className="flex h-14 w-24 items-center justify-center text-xs tabular-nums text-muted-foreground">{clock(s.at_ms)}</span>}
          </button>
          <div className="min-w-0 flex-1">
            <span className="text-xs tabular-nums text-muted-foreground">{clock(s.at_ms)} · {t(`kind_${s.kind}` as never)}</span>
            {editable ? (
              <Input
                className="mt-1"
                value={draft[s.id] ?? s.text}
                maxLength={300}
                placeholder={t('step_placeholder')}
                aria-label={t('step_placeholder')}
                onChange={(e) => setDraft((d) => ({ ...d, [s.id]: e.target.value }))}
                onBlur={() => {
                  const text = draft[s.id];
                  if (text !== undefined && text !== s.text) onChange(steps.map((x) => (x.id === s.id ? { ...x, text } : x)));
                }}
              />
            ) : <div className="text-sm">{s.text}</div>}
          </div>
          {editable && s.image ? (
            <Button size="icon-xs" variant="ghost" aria-label={t('area')} title={t('area')} onClick={() => setCropping(s)}><Crop /></Button>
          ) : null}
          {editable ? (
            <Button size="icon-xs" variant="ghost" aria-label={t('remove_step')} title={t('remove_step')} onClick={() => onChange(steps.filter((x) => x.id !== s.id))}><X /></Button>
          ) : null}
        </li>
      ))}
    </ol>
    <Dialog open={cropping !== null} onOpenChange={(open) => !open && setCropping(null)}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t('area')}</DialogTitle>
          <DialogDescription>{t('area_hint')}</DialogDescription>
        </DialogHeader>
        {cropping?.image ? (
          <BoxEditor box={box} onChange={setBox} label={t('area')} className="rounded-md border">
            {/* eslint-disable-next-line @next/next/no-img-element -- behind the recording's own access check */}
            <img src={`/api/recordings/${recordingId}/images/${cropping.image}`} alt="" draggable={false} className="block w-full" />
          </BoxEditor>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setBox(null)}>{t('area_all')}</Button>
          <Button
            onClick={() => {
              if (cropping) onChange(steps.map((x) => (x.id === cropping.id ? { ...x, box } : x)));
              setCropping(null);
            }}
          >
            {t('area_save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    </>
  );
}

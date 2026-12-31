'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Eraser, FingerprintPattern, PenLine, Stamp, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { drawPicture, MARK_H, MARK_W, markPng } from '@/lib/docs/markImage';
import { applySeal, forgetMyMark, loadMyMarks, type DocumentSeal, type MarkKind, type SealList } from '@/lib/docs/seals';
import { plainError } from '@/lib/ui/plainError';

const MARKS: { kind: MarkKind; icon: typeof PenLine; label: 'signature' | 'stamp' | 'thumb' }[] = [
  { kind: 'sign', icon: PenLine, label: 'signature' },
  { kind: 'stamp', icon: Stamp, label: 'stamp' },
  { kind: 'thumb', icon: FingerprintPattern, label: 'thumb' },
];
type Way = 'saved' | 'draw' | 'type' | 'upload';

function blank(canvas: HTMLCanvasElement | null) {
  canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height);
}

/** The person's mark, made one of four ways: kept from before, drawn, typed, or from a picture. */
function MarkPad({ mark, saved, way, onWay, canvasRef, onForget }: Readonly<{
  mark: MarkKind;
  saved: string | null;
  way: Way;
  onWay: (way: Way) => void;
  canvasRef: React.RefObject<HTMLCanvasElement | null>;
  onForget: () => void;
}>) {
  const t = useTranslations('docs_sign');
  const drawing = useRef(false);
  const file = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState('');
  const ink = mark === 'thumb' ? '#7f1d1d' : '#1e3a5f';

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = e.currentTarget;
    const box = canvas.getBoundingClientRect();
    return { x: ((e.clientX - box.left) * canvas.width) / box.width, y: ((e.clientY - box.top) * canvas.height) / box.height };
  };
  const put = (picked: Blob | undefined) => {
    if (!picked || !canvasRef.current) return;
    setProblem('');
    drawPicture(canvasRef.current, picked)
      .then((ok) => !ok && setProblem(t('upload_empty')))
      .catch(() => setProblem(t('upload_failed')));
  };
  const write = (next: string) => {
    setName(next);
    const canvas = canvasRef.current;
    if (!canvas) return;
    blank(canvas);
    if (!next.trim()) return;
    if (mark === 'stamp') drawStamp(canvas, next.trim());
    else drawName(canvas, next.trim());
  };
  const ways: { value: Way; label: string }[] = [
    ...(saved ? [{ value: 'saved' as const, label: t('way_saved') }] : []),
    { value: 'draw', label: t('way_draw') },
    ...(mark === 'thumb' ? [] : [{ value: 'type' as const, label: t('way_type') }]),
    { value: 'upload', label: t('way_upload') },
  ];
  return (
    <div className="flex flex-col gap-2">
      <Segmented<Way> label={t('way')} size="sm" value={way} onChange={(next) => { blank(canvasRef.current); setName(''); setProblem(''); onWay(next); }} options={ways} />
      {way === 'saved' && saved ? (
        <div className="flex h-40 items-center justify-center rounded-md border bg-white p-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- the person's own mark, an inline picture */}
          <img src={saved} alt={t('way_saved')} className="max-h-full max-w-full object-contain" />
        </div>
      ) : (
        <div className="relative">
          <canvas
            ref={canvasRef}
            width={MARK_W}
            height={MARK_H}
            className="h-40 w-full touch-none rounded-md border bg-white"
            aria-label={t(mark === 'stamp' ? 'stamp' : mark === 'thumb' ? 'thumb' : 'signature')}
            onPointerDown={(e) => {
              if (way !== 'draw') return;
              drawing.current = true;
              const ctx = e.currentTarget.getContext('2d');
              const { x, y } = point(e);
              if (ctx) {
                ctx.fillStyle = ink;
                ctx.beginPath();
                ctx.arc(x, y, mark === 'thumb' ? 8 : 1.4, 0, Math.PI * 2);
                ctx.fill();
                ctx.beginPath();
                ctx.moveTo(x, y);
              }
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              const ctx = e.currentTarget.getContext('2d');
              if (!ctx || !drawing.current) return;
              const { x, y } = point(e);
              ctx.lineCap = 'round';
              ctx.lineJoin = 'round';
              ctx.strokeStyle = ink;
              ctx.lineWidth = mark === 'thumb' ? 16 : 2.5;
              ctx.lineTo(x, y);
              ctx.stroke();
            }}
            onPointerUp={() => { drawing.current = false; }}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (way === 'upload') put(e.dataTransfer.files[0]);
            }}
          />
          {way === 'draw' ? (
            <Button type="button" size="icon-sm" variant="ghost" className="absolute right-1 top-1 text-neutral-600" aria-label={t('clear')} title={t('clear')} onClick={() => blank(canvasRef.current)}><Eraser /></Button>
          ) : null}
        </div>
      )}
      {way === 'type' ? <Input value={name} maxLength={40} autoFocus onChange={(e) => write(e.target.value)} placeholder={t('type_name')} aria-label={t('type_name')} /> : null}
      {way === 'upload' ? (
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => file.current?.click()}><Upload /> {t('choose_picture')}</Button>
          <span className="text-xs text-muted-foreground">{t('upload_hint')}</span>
          <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" tabIndex={-1} aria-hidden onChange={(e) => { put(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      ) : null}
      {way === 'saved' ? <Button type="button" size="sm" variant="ghost" className="self-start text-muted-foreground" onClick={onForget}><Trash2 /> {t('forget')}</Button> : null}
      {problem ? <p className="m-0 text-sm text-destructive" role="alert">{problem}</p> : null}
    </div>
  );
}

function drawName(canvas: HTMLCanvasElement, name: string) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#1e3a5f';
  ctx.font = 'italic 46px "Segoe Script", "Brush Script MT", cursive';
  ctx.textBaseline = 'middle';
  ctx.fillText(name.slice(0, 32), 18, canvas.height / 2);
}

function drawStamp(canvas: HTMLCanvasElement, name: string) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const r = Math.min(canvas.width, canvas.height) / 2 - 10;
  ctx.strokeStyle = '#9f1239';
  ctx.fillStyle = '#9f1239';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 8, 0, Math.PI * 2);
  ctx.stroke();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 18px sans-serif';
  ctx.fillText(name.slice(0, 22) || ' ', cx, cy - 6);
  ctx.font = '12px sans-serif';
  ctx.fillText(new Date().toLocaleDateString(), cx, cy + 18);
}

export function SignDialog({
  open,
  fileId,
  onOpenChange,
  onSealed,
  fixedMark,
  fieldId = null,
  disclosureText,
  guest = false,
  onApply,
}: Readonly<{
  open: boolean;
  fileId: string;
  onOpenChange: (open: boolean) => void;
  onSealed: (seals: SealList) => void;
  /** When a place or a request named the mark, the person cannot switch it. */
  fixedMark?: MarkKind;
  /** The place in the document this signs. */
  fieldId?: string | null;
  /** The terms this person is agreeing to, when they are not the ones in their own language. */
  disclosureText?: string;
  /** Someone without an account: nothing is kept for them. */
  guest?: boolean;
  /** A party applies their mark through the request, instead of sealing alone. */
  onApply?: (image: string, statement: string, disclosure: string, keep: boolean) => Promise<void>;
}>) {
  const t = useTranslations('docs_sign');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [mark, setMark] = useState<MarkKind>('sign');
  const [saved, setSaved] = useState<Partial<Record<MarkKind, string>>>({});
  const [way, setWay] = useState<Way>('draw');
  const [keep, setKeep] = useState(true);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = fixedMark ?? mark;
  const terms = disclosureText || t('disclosure');

  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setAgreed(false);
    setError('');
    if (guest) return undefined;
    loadMyMarks().then((marks) => { if (live) setSaved(marks); }).catch(() => undefined);
    return () => { live = false; };
  }, [open, guest]);
  // The kept mark first, unless the person already chose how to make one.
  const chosen = useRef(false);
  useEffect(() => {
    chosen.current = false;
  }, [open, active]);
  useEffect(() => {
    if (!chosen.current) setWay(saved[active] ? 'saved' : 'draw');
  }, [saved, active, open]);

  const apply = async () => {
    const image = way === 'saved' ? saved[active] : canvasRef.current && markPng(canvasRef.current);
    if (!image) return setError(t('need_mark'));
    if (!agreed) return setError(t('need_agree'));
    setBusy(true);
    setError('');
    try {
      const keepIt = keep && !guest && way !== 'saved';
      if (onApply) await onApply(image, t('agree'), terms, keepIt);
      else onSealed(await applySeal(fileId, active, image, t('agree'), terms, fieldId, keepIt));
      onOpenChange(false);
    } catch (err) {
      setError(plainError(err, t('apply_failed')));
    } finally {
      setBusy(false);
    }
    return undefined;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
        </DialogHeader>
        {fixedMark ? null : (
          <Segmented<MarkKind>
            label={t('kind')}
            className="w-full"
            value={active}
            onChange={setMark}
            options={MARKS.map((m) => ({ value: m.kind, label: <span className="flex items-center gap-1.5"><m.icon className="size-4" />{t(m.label)}</span> }))}
          />
        )}
        <MarkPad
          key={active}
          mark={active}
          saved={saved[active] ?? null}
          way={way}
          onWay={(next) => {
            chosen.current = true;
            setWay(next);
          }}
          canvasRef={canvasRef}
          onForget={() => {
            void forgetMyMark(active).then(() => {
              chosen.current = false;
              setSaved(({ [active]: _, ...rest }) => rest);
            });
          }}
        />
        {!guest && way !== 'saved' ? (
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={keep} onCheckedChange={(value) => setKeep(value === true)} />
            <span>{t('keep')}</span>
          </label>
        ) : null}
        <div className="flex flex-col gap-1">
          <label className="flex items-start gap-2 text-sm">
            <Checkbox checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} className="mt-0.5" />
            <span>{t('agree')}</span>
          </label>
          <details className="pl-6 text-sm">
            <summary className="cursor-pointer text-primary">{t('terms')}</summary>
            <p className="m-0 mt-1 max-h-40 overflow-auto text-xs leading-5 text-muted-foreground">{terms}</p>
          </details>
        </div>
        {error ? <p className="m-0 text-sm text-destructive" role="alert">{error}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t('cancel')}</Button>
          <Button type="button" disabled={busy || !agreed} onClick={() => void apply()}>{t('apply')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SealStrip({
  seals,
  frozen,
  canRevise,
  onRevise,
}: Readonly<{
  seals: DocumentSeal[];
  frozen: boolean;
  canRevise: boolean;
  onRevise: () => void;
}>) {
  const t = useTranslations('docs_sign');
  if (seals.length === 0 && !frozen) return null;
  const label = (mark: MarkKind) => t(mark === 'sign' ? 'signature' : mark === 'stamp' ? 'stamp' : 'thumb');
  const sealed = frozen && seals.some((seal) => seal.matches_current);
  return (
    <section className="doc-seals flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-background px-4 py-2 text-sm" aria-label={t('sealed')}>
      <strong>{sealed ? t('sealed') : t('changed')}</strong>
      <span className="text-muted-foreground">{sealed ? t('frozen_note') : t('changed_note')}</span>
      <details className="order-last w-full">
        <summary className="cursor-pointer text-xs text-muted-foreground">{t('signers', { count: seals.length })}</summary>
        <ul className="m-0 flex list-none flex-wrap gap-3 p-0 pt-2">
          {seals.map((seal) => (
            <li key={seal.id} className="flex items-center gap-2 rounded-md border px-2 py-1">
              {/* eslint-disable-next-line @next/next/no-img-element -- the mark is a picture the person made; the line beside it is the check */}
              <img src={seal.mark_image} alt={label(seal.mark)} className="h-10 max-w-24 rounded bg-white object-contain" />
              <div className="text-xs leading-5">
                <div className="font-medium">{seal.signer_name}</div>
                <div className="text-muted-foreground">{label(seal.mark)}{seal.created_at ? ` · ${new Date(seal.created_at).toLocaleString()}` : ''}</div>
                <div className="text-muted-foreground">{seal.matches_current ? t('matches') : t('older')} · {t('check', { code: seal.hash_short })}</div>
              </div>
            </li>
          ))}
        </ul>
      </details>
      {frozen && canRevise ? (
        <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={onRevise} title={t('new_version_hint')}>
          {t('new_version')}
        </Button>
      ) : null}
    </section>
  );
}

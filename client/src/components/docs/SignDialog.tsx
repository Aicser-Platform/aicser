'use client';

import { useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { FingerprintPattern, PenLine, Stamp } from 'lucide-react';
import { Button } from '@/components/aicser-ui/button';
import { Checkbox } from '@/components/aicser-ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { Input } from '@/components/aicser-ui/input';
import { applySeal, type DocumentSeal, type MarkKind, type SealList } from '@/lib/docs/seals';

const MARKS: { kind: MarkKind; icon: typeof PenLine; label: 'signature' | 'stamp' | 'thumb' }[] = [
  { kind: 'sign', icon: PenLine, label: 'signature' },
  { kind: 'stamp', icon: Stamp, label: 'stamp' },
  { kind: 'thumb', icon: FingerprintPattern, label: 'thumb' },
];

function blank(canvas: HTMLCanvasElement | null) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function hasInk(canvas: HTMLCanvasElement | null): boolean {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return false;
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] > 8) return true;
  }
  return false;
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
  disclosureText,
  onApply,
}: Readonly<{
  open: boolean;
  fileId: string;
  onOpenChange: (open: boolean) => void;
  onSealed: (seals: SealList) => void;
  /** When a request named the mark, the person cannot switch it. */
  fixedMark?: MarkKind;
  /** The consent sentence this person is confirming, when it is not the one in their own language. */
  disclosureText?: string;
  /** A party applies their mark through the request, instead of sealing alone. */
  onApply?: (image: string, statement: string, disclosure: string) => Promise<void>;
}>) {
  const t = useTranslations('docs_sign');
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const [mark, setMark] = useState<MarkKind>(fixedMark ?? 'sign');
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [readNotice, setReadNotice] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const active = fixedMark ?? mark;
  const notice = disclosureText || t('disclosure');

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const box = canvas.getBoundingClientRect();
    return { x: ((e.clientX - box.left) * canvas.width) / box.width, y: ((e.clientY - box.top) * canvas.height) / box.height };
  };

  const draw = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !drawing.current) return;
    const { x, y } = point(e);
    ctx.lineCap = 'round';
    ctx.strokeStyle = active === 'thumb' ? '#7f1d1d' : '#1e3a5f';
    ctx.lineWidth = active === 'thumb' ? 16 : 2.5;
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const apply = async () => {
    const canvas = canvasRef.current;
    if (!hasInk(canvas)) {
      setError(t('need_mark'));
      return;
    }
    if (!readNotice) {
      setError(t('need_notice'));
      return;
    }
    if (!agreed) {
      setError(t('need_agree'));
      return;
    }
    setBusy(true);
    setError('');
    try {
      const image = canvas!.toDataURL('image/png');
      if (onApply) await onApply(image, t('agree'), notice);
      else onSealed(await applySeal(fileId, active, image, t('agree'), notice));
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('apply_failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('intro')}</DialogDescription>
        </DialogHeader>
        {fixedMark ? null : (
          <div className="flex gap-1">
            {MARKS.map((item) => (
              <Button key={item.kind} type="button" size="sm" variant={active === item.kind ? 'default' : 'outline'} onClick={() => { setMark(item.kind); blank(canvasRef.current); }}>
                <item.icon /> {t(item.label)}
              </Button>
            ))}
          </div>
        )}
        <p className="text-xs text-muted-foreground">{active === 'stamp' ? t('stamp_hint') : active === 'thumb' ? t('thumb_hint') : t('draw')}</p>
        <canvas
          ref={canvasRef}
          width={520}
          height={160}
          className="w-full touch-none rounded-md border bg-white"
          aria-label={t(active === 'stamp' ? 'stamp' : active === 'thumb' ? 'thumb' : 'signature')}
          onPointerDown={(e) => {
            drawing.current = true;
            const ctx = canvasRef.current?.getContext('2d');
            const { x, y } = point(e);
            if (ctx) {
              ctx.fillStyle = active === 'thumb' ? '#7f1d1d' : '#1e3a5f';
              ctx.beginPath();
              ctx.arc(x, y, active === 'thumb' ? 8 : 1.4, 0, Math.PI * 2);
              ctx.fill();
              ctx.beginPath();
              ctx.moveTo(x, y);
            }
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={draw}
          onPointerUp={() => { drawing.current = false; }}
        />
        <div className="flex gap-2">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('type_name')} aria-label={t('type_name')} />
          <Button type="button" variant="outline" disabled={!name.trim()} onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            if (active === 'stamp') drawStamp(canvas, name.trim());
            else drawName(canvas, name.trim());
          }}>
            {active === 'stamp' ? t('make_stamp') : t('use_name')}
          </Button>
          <Button type="button" variant="ghost" onClick={() => blank(canvasRef.current)}>{t('clear')}</Button>
        </div>
        <div className="max-h-36 overflow-auto rounded-md border bg-muted/40 p-3 text-xs leading-5">{notice}</div>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={readNotice} onCheckedChange={(value) => setReadNotice(value === true)} className="mt-0.5" />
          <span>{t('read_notice')}</span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <Checkbox checked={agreed} onCheckedChange={(value) => setAgreed(value === true)} className="mt-0.5" />
          <span>{t('agree')}</span>
        </label>
        <div className="space-y-1 text-xs text-muted-foreground">
          <div className="font-medium text-foreground">{t('concerns')}</div>
          <p>{t('c_copy')}</p>
          <p>{t('c_change')}</p>
          <p>{t('c_thumb')}</p>
          <p>{t('c_who')}</p>
        </div>
        {error ? <p className="text-sm text-destructive" role="alert">{error}</p> : null}
        <DialogFooter>
          <Button type="button" disabled={busy} onClick={() => void apply()}>{t('apply')}</Button>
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
  const current = seals.some((seal) => seal.matches_current);
  return (
    <section className="doc-seals border-b bg-background px-4 py-3 text-sm" aria-label={t('sealed')}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <strong>{current && frozen ? t('sealed') : t('changed')}</strong>
        <span className="text-muted-foreground">{current && frozen ? t('frozen_note') : t('changed_note')}</span>
        {frozen && canRevise ? (
          <Button type="button" size="sm" variant="outline" className="ml-auto" onClick={onRevise} title={t('new_version_hint')}>
            {t('new_version')}
          </Button>
        ) : null}
      </div>
      <ul className="flex flex-wrap gap-3">
        {seals.map((seal) => (
          <li key={seal.id} className="flex items-center gap-2 rounded-md border px-2 py-1">
            {/* The mark is a picture the person made. The line under it is the check. */}
            <img src={seal.mark_image} alt={label(seal.mark)} className="h-12 max-w-24 object-contain" />
            <div className="text-xs leading-5">
              <div className="font-medium">{seal.signer_name}</div>
              <div className="text-muted-foreground">
                {label(seal.mark)}
                {seal.created_at ? ` · ${new Date(seal.created_at).toLocaleString()}` : ''}
              </div>
              <div className="text-muted-foreground">{seal.matches_current ? t('matches') : t('older')} · {t('check', { code: seal.hash_short })}</div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

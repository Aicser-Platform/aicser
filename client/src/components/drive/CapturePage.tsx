'use client';

/**
 * Unified Capture Hub (/capture):
 * 1. Document OCR — offline-first receipt, invoice & bill extraction into Drive/Accounting
 * 2. Scan (Barcode / QR) — live camera BarcodeDetector (with manual fallback) to look up shop SKUs,
 *    ring up a 1-tap sale, record stock-in, quick-create missing products, or decode payment QRs
 * 3. Shop Photo — snap a shelf, payment slip, or handwritten price list straight into /shop
 */

import { useMutation, useQuery } from '@tanstack/react-query';
import { Camera, Check, ImageUp, PackagePlus, Plus, QrCode, ScanBarcode, ShoppingBag, Store, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/aicser-ui/button';
import { Input } from '@/components/aicser-ui/input';
import { Segmented } from '@/components/aicser-ui/segmented';
import { filesService } from '@/services/filesService';
import { fetchApi } from '@/utils/api';
import { ExtractionReview } from './FilePanel';
import { useProjectId } from './useDrive';
import * as queue from '@/lib/drive/offlineQueue';
import { UiText, useUiText } from '@/lib/i18n/uiText';

type CaptureMode = 'document' | 'scan' | 'shop';

type BarcodeResult = {
  found: boolean;
  barcode: string;
  product: {
    id: string;
    name: string;
    price: number;
    unit_cost?: number | null;
    category?: string | null;
    barcode?: string | null;
    on_hand?: number | null;
    available: boolean;
  } | null;
};

type DetectedBarcode = { rawValue?: string; format?: string };
type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => {
  detect: (source: HTMLVideoElement) => Promise<DetectedBarcode[]>;
};

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function CapturePage() {
  const uiText = useUiText();
  const t = useTranslations('capture');
  const searchParams = useSearchParams();
  const initialMode = (searchParams?.get('mode') as CaptureMode) || 'document';
  const [mode, setMode] = useState<CaptureMode>(
    initialMode === 'scan' || initialMode === 'shop' ? initialMode : 'document',
  );
  const projectId = useProjectId();

  // ── Document OCR state (existing offline-first flow) ──
  const camera = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const templates = useQuery({ queryKey: ['file-templates', projectId], queryFn: () => filesService.templates(projectId) });
  const starters = useQuery({ queryKey: ['file-starters'], queryFn: () => filesService.starters(), staleTime: Infinity });
  const choices = [
    ...(templates.data?.items ?? []).map((x) => ({ value: `t:${x.id}`, label: x.name })),
    ...(starters.data?.items ?? [])
      .filter((s) => ['receipt', 'invoice'].includes(s.key) && !(templates.data?.items ?? []).some((x) => x.starter === s.key))
      .map((s) => ({ value: `s:${s.key}`, label: s.name })),
  ].slice(0, 4);
  const [picked, setPicked] = useState<string | null>(null);
  const what = picked ?? choices[0]?.value ?? 's:receipt';
  const [extractionId, setExtractionId] = useState<string | null>(null);

  const send = useMutation({
    mutationFn: async (file: File) => {
      const { items } = await filesService.upload([file], projectId, null, 'form');
      const made = items[0];
      if (!made || made.error) throw new Error(made?.error || t('failed'));
      const [kind, key] = what.split(':');
      const res = await filesService.extract(made.id, projectId, kind === 't' ? { template_id: key } : { starter: key });
      return res.extraction_id;
    },
    onSuccess: setExtractionId,
    onError: (e) => toast.error(message(e)),
  });

  const onFile = (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      void queue.add(file, what).then(() => { setWaiting((n) => n + 1); toast.info(t('saved_offline')); });
      return;
    }
    send.mutate(file);
  };

  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    void queue.count().then(setWaiting);
    const flush = async () => {
      for (const item of await queue.all()) {
        try {
          const { items } = await filesService.upload([item.file], projectId, null, 'form');
          const made = items[0];
          if (made && !made.error) {
            const [kind, key] = item.what.split(':');
            await filesService.extract(made.id, projectId, kind === 't' ? { template_id: key } : { starter: key });
          }
          await queue.remove(item.id);
        } catch {
          return;
        }
      }
      const left = await queue.count();
      setWaiting(left);
      if (!left) toast.success(t('sent_after_offline'));
    };
    window.addEventListener('online', flush);
    if (navigator.onLine) void flush();
    return () => window.removeEventListener('online', flush);
  }, [projectId, t]);

  // ── Barcode / QR Scanner state ──
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [scanning, setScanning] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [scannedRaw, setScannedRaw] = useState<string | null>(null);
  const [lookup, setLookup] = useState<BarcodeResult | null>(null);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [newName, setNewName] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [newCost, setNewCost] = useState('');
  const [newCat, setNewCat] = useState('');
  const [actionBusy, setActionBusy] = useState(false);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setScanning(false);
  }, []);

  useEffect(() => () => stopCamera(), [stopCamera]);
  useEffect(() => {
    if (mode !== 'scan') stopCamera();
  }, [mode, stopCamera]);

  const handleCode = useCallback(async (raw: string) => {
    const clean = raw.trim();
    if (!clean) return;
    stopCamera();
    setScannedRaw(clean);
    setLookup(null);
    if (clean.startsWith('http://') || clean.startsWith('https://')) {
      return;
    }
    setLookupBusy(true);
    try {
      const res = await fetchApi<BarcodeResult>(`/shop/barcode/${encodeURIComponent(clean)}`);
      setLookup(res);
    } catch (err) {
      toast.error(message(err));
    } finally {
      setLookupBusy(false);
    }
  }, [stopCamera]);

  const startScanner = async () => {
    const Detector = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      toast.info(uiText("Live camera barcode scanning is not supported in this browser — enter the code below."));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      const detector = new Detector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'] });
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play();
        }
      });
      const tick = async () => {
        if (!streamRef.current || !videoRef.current) return;
        try {
          if (videoRef.current.readyState >= 2) {
            const found = await detector.detect(videoRef.current);
            if (found[0]?.rawValue) {
              void handleCode(found[0].rawValue);
              return;
            }
          }
        } catch {
          // frame decode error: retry next tick
        }
        if (streamRef.current) window.setTimeout(() => void tick(), 250);
      };
      window.setTimeout(() => void tick(), 400);
    } catch (err) {
      toast.error(message(err));
      stopCamera();
    }
  };

  const quickShopSay = async (sentence: string) => {
    setActionBusy(true);
    try {
      await fetchApi('/shop/say', { method: 'POST', body: JSON.stringify({ text: sentence }) });
      toast.success(`Recorded: ${sentence}`);
      if (scannedRaw) void handleCode(scannedRaw);
    } catch (err) {
      toast.error(message(err));
    } finally {
      setActionBusy(false);
    }
  };

  const quickCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newPrice) return;
    setActionBusy(true);
    try {
      await fetchApi('/shop/products', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          price: Number(newPrice),
          unit_cost: newCost ? Number(newCost) : undefined,
          category: newCat.trim() || undefined,
          barcode: scannedRaw || undefined,
          available: true,
        }),
      });
      toast.success(`Added ${newName.trim()} to your shop.`);
      setNewName('');
      setNewPrice('');
      setNewCost('');
      setNewCat('');
      if (scannedRaw) void handleCode(scannedRaw);
    } catch (err) {
      toast.error(message(err));
    } finally {
      setActionBusy(false);
    }
  };

  // ── Shop Photo / Slip quick-capture ──
  const shopCam = useRef<HTMLInputElement>(null);
  const [shopNote, setShopNote] = useState('');
  const [shopBusy, setShopBusy] = useState(false);

  const sendShopPhoto = async (list: FileList | null) => {
    const file = list?.[0];
    if (!file) return;
    setShopBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      if (shopNote.trim()) form.append('note', shopNote.trim());
      await fetchApi('/shop/attach', { method: 'POST', body: form });
      toast.success(uiText("Captured and recorded in My shop."));
      setShopNote('');
    } catch (err) {
      toast.error(message(err));
    } finally {
      setShopBusy(false);
    }
  };

  return (
    <main className="mx-auto flex min-h-[calc(100dvh-4rem)] w-full max-w-md flex-col gap-5 px-4 py-6">
      <header className="flex items-start justify-between gap-2">
        <div>
          <h1 className="m-0 text-xl font-semibold">{t('title')}</h1>
          <p className="m-0 text-sm text-muted-foreground">{t('subtitle')}</p>
        </div>
        <Button asChild size="sm" variant="outline" className="shrink-0 gap-1.5">
          <Link href="/shop"><Store className="size-3.5" /><UiText s="Shop" /></Link>
        </Button>
      </header>

      <Segmented
        label={uiText("Capture mode")}
        value={mode}
        onChange={(v) => setMode(v as CaptureMode)}
        options={[
          { value: 'document', label: 'Document' },
          { value: 'scan', label: 'Scan QR / SKU' },
          { value: 'shop', label: 'Shop photo' },
        ]}
      />

      {mode === 'document' ? (
        extractionId ? (
          <>
            <ExtractionReview extractionId={extractionId} projectId={projectId} />
            <Button variant="outline" size="lg" onClick={() => setExtractionId(null)}>
              <Camera /> {t('another')}
            </Button>
          </>
        ) : (
          <>
            {choices.length > 1 && (
              <Segmented label={t('what')} value={what} onChange={setPicked} options={choices} />
            )}
            <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={(e) => { onFile(e.target.files); e.target.value = ''; }} />
            <input ref={picker} type="file" accept="image/*,application/pdf" className="hidden"
              onChange={(e) => { onFile(e.target.files); e.target.value = ''; }} />
            <Button size="lg" className="h-28 flex-col gap-2 text-base" disabled={send.isPending} onClick={() => camera.current?.click()}>
              <Camera className="size-8" />
              {send.isPending ? t('sending') : t('take_photo')}
            </Button>
            <Button variant="outline" size="lg" disabled={send.isPending} onClick={() => picker.current?.click()}>
              <ImageUp /> {t('choose_file')}
            </Button>
            {waiting ? <p className="m-0 text-sm">{t('waiting_offline', { count: waiting })}</p> : null}
            <p className="m-0 text-xs text-muted-foreground">{t('privacy')}</p>
          </>
        )
      ) : mode === 'scan' ? (
        <div className="flex flex-col gap-4">
          {scanning ? (
            <div className="relative overflow-hidden rounded-xl border bg-black">
              <video ref={videoRef} playsInline muted className="aspect-[4/3] w-full object-cover" />
              <Button size="icon-sm" variant="secondary" className="absolute right-2 top-2" onClick={stopCamera} aria-label={uiText("Stop scanner")}>
                <X className="size-4" />
              </Button>
            </div>
          ) : (
            <Button size="lg" className="h-24 flex-col gap-2 text-base" onClick={() => void startScanner()}>
              <ScanBarcode className="size-7" />
              <UiText s="Open Barcode / QR Scanner" />
            </Button>
          )}

          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void handleCode(manualCode);
            }}
          >
            <Input
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder={uiText("Or type / paste barcode or QR…")}
            />
            <Button type="submit" variant="outline" disabled={!manualCode.trim() || lookupBusy}><UiText s="Lookup" /></Button>
          </form>

          {scannedRaw && (scannedRaw.startsWith('http://') || scannedRaw.startsWith('https://')) ? (
            <div className="rounded-xl border bg-card p-4 text-sm">
              <div className="flex items-center gap-2 font-medium"><QrCode className="size-4 text-primary" /><UiText s="QR link detected" /></div>
              <p className="mt-1 break-all text-xs text-muted-foreground">{scannedRaw}</p>
              <div className="mt-3 flex gap-2">
                <Button asChild size="sm"><a href={scannedRaw} target="_blank" rel="noreferrer"><UiText s="Open link" /></a></Button>
                <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard?.writeText(scannedRaw); toast.success(uiText("Copied")); }}><UiText s="Copy" /></Button>
              </div>
            </div>
          ) : null}

          {lookup?.found && lookup.product ? (
            <div className="rounded-xl border bg-card p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="m-0 text-base font-semibold">{lookup.product.name}</h2>
                  <p className="m-0 text-xs text-muted-foreground">SKU {lookup.barcode}{lookup.product.on_hand != null ? ` · On hand: ${lookup.product.on_hand}` : ''}</p>
                </div>
                <span className="text-base font-semibold tabular-nums">{lookup.product.price}</span>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <Button size="sm" disabled={actionBusy} onClick={() => void quickShopSay(`sold 1 ${lookup.product!.name}`)}>
                  <ShoppingBag className="mr-1.5 size-3.5" /><UiText s="Sold 1" />
                </Button>
                <Button size="sm" variant="outline" disabled={actionBusy} onClick={() => void quickShopSay(`got 1 ${lookup.product!.name}`)}>
                  <Plus className="mr-1.5 size-3.5" /><UiText s="Stock in +1" />
                </Button>
              </div>
            </div>
          ) : lookup && !lookup.found ? (
            <form onSubmit={quickCreateProduct} className="space-y-2.5 rounded-xl border bg-card p-4">
              <div className="flex items-center gap-2 text-sm font-medium">
                <PackagePlus className="size-4 text-primary" />
                <UiText s="New product for barcode" /> {lookup.barcode}
              </div>
              <Input required value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={uiText("Product name")} />
              <div className="grid grid-cols-2 gap-2">
                <Input required type="number" step="any" min="0" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder={uiText("Sell price")} />
                <Input type="number" step="any" min="0" value={newCost} onChange={(e) => setNewCost(e.target.value)} placeholder={uiText("Unit cost (opt.)")} />
              </div>
              <Input value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder={uiText("Category (optional)")} />
              <Button type="submit" size="sm" className="w-full gap-1.5" disabled={actionBusy}>
                <Check className="size-4" /><UiText s="Save to Shop" />
              </Button>
            </form>
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-xs text-muted-foreground">
            <UiText s="Snap a payment slip, supplier bill, or shelf price list—AI reads it straight into your Shop books." />
          </p>
          <Input value={shopNote} onChange={(e) => setShopNote(e.target.value)} placeholder={uiText("Optional note (e.g. paid Sok for 24 Coke)")} />
          <input ref={shopCam} type="file" accept="image/*" capture="environment" className="hidden"
            onChange={(e) => { void sendShopPhoto(e.target.files); e.target.value = ''; }} />
          <Button size="lg" className="h-28 flex-col gap-2 text-base" disabled={shopBusy} onClick={() => shopCam.current?.click()}>
            <Camera className="size-8" />
            {shopBusy ? 'Reading into Shop…' : 'Snap photo for Shop'}
          </Button>
        </div>
      )}
    </main>
  );
}

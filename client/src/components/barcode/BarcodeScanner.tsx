'use client';

/** Point the camera at a barcode. Where a page may not use the camera (inside some apps), a photo of it works too. */
import { useState } from 'react';
import { ImageUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import { FileButton } from '@/components/aicser-ui/file-button';
import { readCode } from '@/lib/barcode/read';
import { useBarcodeCamera } from './useBarcodeCamera';

export function BarcodeScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const t = useTranslations('barcode');
  const [missed, setMissed] = useState(false);
  const { video, blocked } = useBarcodeCamera(true, onCode);
  const fromPhoto = async (file: File | undefined) => {
    if (!file) return;
    setMissed(false);
    const code = await readCode(file).catch(() => null);
    if (code) onCode(code);
    else setMissed(true);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('scan')}</DialogTitle>
          <DialogDescription>{blocked ? t('camera_blocked') : t('scan_hint')}</DialogDescription>
        </DialogHeader>
        {blocked ? null : (
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video ref={video} playsInline muted className="aspect-[4/3] w-full object-cover" />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-lg border-2 border-white/80"
            />
          </div>
        )}
        {missed ? (
          <p role="alert" className="m-0 text-sm text-destructive">
            {t('photo_missed')}
          </p>
        ) : null}
        <FileButton variant="outline" accept="image/*" onFiles={(files) => void fromPhoto(files[0])}>
          <ImageUp />
          {t('use_photo')}
        </FileButton>
      </DialogContent>
    </Dialog>
  );
}

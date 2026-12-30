'use client';

/** The camera as a counter's scanner: every barcode that comes into view is handed over (see scanGate). */
import { useTranslations } from 'next-intl';
import { useBarcodeCamera } from './useBarcodeCamera';

export function ScanCamera({
  active = true,
  onCode,
  className = '',
}: {
  active?: boolean;
  onCode: (code: string) => void;
  className?: string;
}) {
  const t = useTranslations('scanner');
  const { video, blocked } = useBarcodeCamera(active, onCode, true);
  if (blocked) {
    return (
      <p role="alert" className="m-0 rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
        {t('camera_blocked')}
      </p>
    );
  }
  return (
    <div className={`relative overflow-hidden rounded-xl bg-black ${className}`}>
      <video ref={video} playsInline muted className="size-full object-cover" />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-8 top-1/2 h-24 -translate-y-1/2 rounded-lg border-2 border-white/80"
      />
    </div>
  );
}

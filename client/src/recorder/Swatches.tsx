'use client';

import React, { useRef } from 'react';
import { useTranslations } from 'next-intl';
import { Ban, Droplets, ImagePlus } from 'lucide-react';
import { cn } from '@/lib/ui/utils';
import { notify } from '@/lib/ui/notify';
import { keepPicture } from './camera';
import { cssOf, PAINTS } from './paints';

/** A background: none, a paint, and for the camera also blur or the person's own picture. */
export function Swatches({ value, onChange, label, camera = false }: { value: string; onChange: (value: string) => void; label: string; camera?: boolean }) {
  const t = useTranslations('recorder');
  const file = useRef<HTMLInputElement>(null);
  const choice = (id: string, name: string, style?: React.CSSProperties, icon?: React.ReactNode, onPick?: () => void) => (
    <button
      key={id}
      type="button"
      role="radio"
      aria-checked={value === id}
      aria-label={name}
      title={name}
      onClick={onPick ?? (() => onChange(id))}
      style={style}
      className={cn('flex size-6 shrink-0 items-center justify-center rounded-full border text-muted-foreground outline-offset-2 [&_svg]:size-3.5', value === id && 'outline-2 outline-primary')}
    >
      {icon}
    </button>
  );
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap items-center gap-1.5">
      {choice('none', t('paint_none'), undefined, <Ban />)}
      {camera ? choice('blur', t('paint_blur'), undefined, <Droplets />) : null}
      {Object.entries(PAINTS).map(([id, paint]) => choice(id, t(`paint_${id}` as never), { background: cssOf(paint) }))}
      {camera ? (
        <>
          {choice('picture', t('paint_picture'), undefined, <ImagePlus />, () => file.current?.click())}
          <input
            ref={file}
            type="file"
            accept="image/*"
            className="hidden"
            tabIndex={-1}
            aria-hidden
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              if (picked) keepPicture(picked).then(() => {
                onChange('none');
                onChange('picture');
              }).catch(() => notify.error(t('picture_failed')));
            }}
          />
        </>
      ) : null}
    </div>
  );
}

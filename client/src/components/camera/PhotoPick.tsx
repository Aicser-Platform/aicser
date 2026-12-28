'use client';

/** One photo, taken with the camera or chosen from the device. Phones and computers show the camera here; where a page
 * may not use it (inside some apps), a phone's own camera app opens instead. */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera, ImageUp, RotateCcw } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/aicser-ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/aicser-ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/aicser-ui/dropdown-menu';
import { startCamera } from '@/lib/camera';

const LARGEST = 1600;

/** The middle square of what the camera sees, as the dialog shows it. */
function shoot(video: HTMLVideoElement): Promise<File | null> {
  const side = Math.min(video.videoWidth, video.videoHeight);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = Math.min(side, LARGEST);
  const draw = canvas.getContext('2d');
  if (!side || !draw) return Promise.resolve(null);
  const [left, top] = [(video.videoWidth - side) / 2, (video.videoHeight - side) / 2];
  draw.drawImage(video, left, top, side, side, 0, 0, canvas.width, canvas.height);
  return new Promise((done) =>
    canvas.toBlob(
      (blob) => done(blob && new File([blob], `photo-${Date.now()}.jpg`, { type: 'image/jpeg' })),
      'image/jpeg',
      0.9
    )
  );
}

function CameraDialog({
  onPhoto,
  onChoose,
  onClose,
}: {
  onPhoto: (file: File) => void;
  onChoose: (camera: boolean) => void;
  onClose: () => void;
}) {
  const t = useTranslations('photo');
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<'starting' | 'on' | 'blocked'>('starting');
  const [shot, setShot] = useState<{ file: File; url: string } | null>(null);
  const [phone] = useState(() => window.matchMedia('(pointer: coarse)').matches);

  useEffect(() => {
    let left = false;
    const camera = startCamera(() => video.current, 1920, 1440);
    camera.ready.then(
      () => !left && setState('on'),
      () => {
        camera.stop();
        if (!left) setState('blocked');
      }
    );
    return () => {
      left = true;
      camera.stop();
    };
  }, []);
  useEffect(() => () => void (shot && URL.revokeObjectURL(shot.url)), [shot]);

  const take = async () => {
    const file = video.current && (await shoot(video.current));
    if (file) setShot({ file, url: URL.createObjectURL(file) });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t('take')}</DialogTitle>
          <DialogDescription>{state === 'blocked' ? t('blocked') : t('hint')}</DialogDescription>
        </DialogHeader>
        {state === 'blocked' ? null : (
          <div className="relative mx-auto aspect-square w-full max-w-[55vh] overflow-hidden rounded-xl bg-black">
            <video ref={video} playsInline muted className="size-full object-cover" />
            {shot ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shot.url} alt={t('preview')} className="absolute inset-0 size-full object-cover" />
            ) : null}
          </div>
        )}
        <div className="flex gap-2">
          {shot ? (
            <>
              <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => setShot(null)}>
                <RotateCcw />
                {t('again')}
              </Button>
              <Button type="button" className="h-11 flex-1" onClick={() => onPhoto(shot.file)}>
                {t('use')}
              </Button>
            </>
          ) : (
            <>
              <Button type="button" variant="outline" className="h-11 flex-1" onClick={() => onChoose(false)}>
                <ImageUp />
                {t('choose')}
              </Button>
              {state !== 'blocked' ? (
                <Button type="button" className="h-11 flex-1" disabled={state !== 'on'} onClick={() => void take()}>
                  <Camera />
                  {t('shoot')}
                </Button>
              ) : phone ? (
                <Button type="button" className="h-11 flex-1" onClick={() => onChoose(true)}>
                  <Camera />
                  {t('open_camera')}
                </Button>
              ) : null}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** ``children`` is the button that opens the choice. */
export function PhotoPick({ onPhoto, children }: { onPhoto: (file: File) => void; children: ReactNode }) {
  const t = useTranslations('photo');
  const [camera, setCamera] = useState(false);
  const files = useRef<HTMLInputElement>(null);
  const phoneCamera = useRef<HTMLInputElement>(null);
  const picked = (file: File | undefined) => {
    if (!file) return;
    setCamera(false);
    onPhoto(file);
  };
  return (
    <>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>{children}</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem className="min-h-10 gap-2 px-2.5" onSelect={() => setCamera(true)}>
            <Camera />
            {t('take')}
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-10 gap-2 px-2.5" onSelect={() => files.current?.click()}>
            <ImageUp />
            {t('choose')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {[files, phoneCamera].map((ref, i) => (
        <input
          key={i}
          ref={ref}
          type="file"
          accept="image/*"
          capture={i ? 'environment' : undefined}
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            picked(file);
          }}
        />
      ))}
      {camera ? (
        <CameraDialog
          onPhoto={picked}
          onChoose={(own) => (own ? phoneCamera : files).current?.click()}
          onClose={() => setCamera(false)}
        />
      ) : null}
    </>
  );
}

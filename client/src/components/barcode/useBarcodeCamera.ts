'use client';

import { useEffect, useRef, useState } from 'react';
import { scanGate } from '@/lib/barcode/codes';
import { loadReader, readCode } from '@/lib/barcode/read';
import { startCamera } from '@/lib/camera';

/** Runs the camera while ``active`` and hands over the first barcode it reads, or with ``each`` every one that comes
 * into view; the camera is always let go after. */
export function useBarcodeCamera(active: boolean, onCode: (code: string) => void, each = false) {
  const video = useRef<HTMLVideoElement>(null);
  const [blocked, setBlocked] = useState(false);
  const report = useRef(onCode);
  useEffect(() => {
    report.current = onCode;
  });

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    const camera = startCamera(() => video.current, 1280, 720);
    let timer = 0;
    const canvas = document.createElement('canvas');
    const isNew = scanGate();

    const look = async () => {
      const el = video.current;
      if (stopped) return;
      if (el && el.readyState >= 2 && el.videoWidth) {
        const scale = Math.min(1, 1280 / el.videoWidth);
        canvas.width = Math.round(el.videoWidth * scale);
        canvas.height = Math.round(el.videoHeight * scale);
        const draw = canvas.getContext('2d', { willReadFrequently: true });
        if (draw) {
          draw.drawImage(el, 0, 0, canvas.width, canvas.height);
          const code = await readCode(draw.getImageData(0, 0, canvas.width, canvas.height)).catch(() => null);
          if (stopped) return;
          if (code && isNew(code, performance.now())) {
            if (!each) navigator.vibrate?.(60);
            report.current(code);
            if (!each) return;
          }
        }
      }
      timer = window.setTimeout(() => void look(), each ? 60 : 150);
    };

    void (async () => {
      setBlocked(false);
      try {
        await Promise.all([camera.ready, loadReader()]);
        if (stopped) return;
        void look();
      } catch {
        camera.stop();
        if (!stopped) setBlocked(true);
      }
    })();

    return () => {
      stopped = true;
      window.clearTimeout(timer);
      camera.stop();
    };
  }, [active, each]);

  return { video, blocked };
}

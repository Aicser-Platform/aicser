'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { clampZoom, fitZoom } from './zoom';

/**
 * Zoom for a paged document: fits the page to a narrow window (a phone) until the person sets a zoom
 * themselves, and then keeps theirs. Attach `deskRef` to the scrolling area around the page.
 */
export function useFitZoom(pageWidthPx: number) {
  const deskRef = useRef<HTMLDivElement | null>(null);
  const [zoom, setZoomState] = useState(1);
  const chosen = useRef(false);

  useEffect(() => {
    const desk = deskRef.current;
    if (!desk || typeof ResizeObserver === 'undefined') return;
    const fit = () => {
      if (!chosen.current) setZoomState(fitZoom(desk.clientWidth, pageWidthPx));
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(desk);
    return () => observer.disconnect();
  }, [pageWidthPx]);

  const setZoom = useCallback((z: number) => {
    chosen.current = true;
    setZoomState(clampZoom(z));
  }, []);

  return { deskRef, zoom, setZoom };
}

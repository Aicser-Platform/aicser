'use client';

/** A panel width the person drags with a handle, kept per browser. Returns the width and a mousedown handler for
 * the handle. `edge` says which side of the panel the handle sits on (right: dragging right widens it).
 * A press without movement is a click: `onClick` runs instead (e.g. collapse the sidebar). */
import { useCallback, useRef, useState } from 'react';

export function useDragWidth(key: string, { min, max, initial, edge = 'right', onClick }: {
  min: number; max: number; initial: number; edge?: 'left' | 'right'; onClick?: () => void;
}) {
  const [width, setWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return initial;
    const saved = Number(window.localStorage.getItem(key));
    return Number.isFinite(saved) && saved >= min && saved <= max ? saved : initial;
  });
  const [dragging, setDragging] = useState(false);
  const live = useRef(width);
  live.current = width;

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startW = live.current;
    let moved = false;
    const onMove = (me: MouseEvent) => {
      const delta = (me.clientX - startX) * (edge === 'right' ? 1 : -1);
      if (!moved && Math.abs(delta) < 3) return;
      if (!moved) {
        moved = true;
        setDragging(true);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
      }
      setWidth(Math.min(max, Math.max(min, startW + delta)));
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      setDragging(false);
      if (moved) window.localStorage.setItem(key, String(live.current));
      else onClick?.();
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [edge, key, max, min, onClick]);

  const onKeyDown = useCallback((e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 32 : 16;
    const grow = edge === 'right' ? 'ArrowRight' : 'ArrowLeft';
    const shrink = edge === 'right' ? 'ArrowLeft' : 'ArrowRight';
    if (e.key !== grow && e.key !== shrink) return;
    e.preventDefault();
    const next = Math.min(max, Math.max(min, live.current + (e.key === grow ? step : -step)));
    setWidth(next);
    window.localStorage.setItem(key, String(next));
  }, [edge, key, max, min]);

  return { width, dragging, onMouseDown, onKeyDown };
}

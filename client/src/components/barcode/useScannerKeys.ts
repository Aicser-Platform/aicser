'use client';

import { useEffect, useRef } from 'react';
import { typedChar } from '@/lib/barcode/codes';

const FAST_MS = 60; // no one types this fast; scanners do
const SHORTEST = 4;

/**
 * A USB or Bluetooth scanner anywhere on the page: it types the code and presses Enter, whatever has the focus. The
 * code is handed over, and a box it was typed into (a quantity, say) gets back what it had.
 */
export function useScannerKeys(onCode: (code: string) => void, listens: (target: Element | null) => boolean) {
  const latest = useRef({ onCode, listens });
  useEffect(() => {
    latest.current = { onCode, listens };
  });
  useEffect(() => {
    let code = '';
    let last = 0;
    let box: { el: HTMLInputElement | HTMLTextAreaElement; value: string } | null = null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Shift') return;
      const quick = e.timeStamp - last <= FAST_MS;
      last = e.timeStamp;
      const target = e.target instanceof Element ? e.target : null;
      if (e.key === 'Enter') {
        const scanned = quick && code.length >= SHORTEST ? code : null;
        const typedIn = box;
        code = '';
        box = null;
        if (!scanned || !latest.current.listens(target)) return;
        e.preventDefault();
        e.stopPropagation();
        if (typedIn) {
          const proto = typedIn.el instanceof HTMLTextAreaElement ? HTMLTextAreaElement : HTMLInputElement;
          Object.getOwnPropertyDescriptor(proto.prototype, 'value')?.set?.call(typedIn.el, typedIn.value);
          typedIn.el.dispatchEvent(new Event('input', { bubbles: true }));
        }
        latest.current.onCode(scanned);
        return;
      }
      const char = e.ctrlKey || e.metaKey || e.altKey ? null : typedChar(e);
      if (char === null || !quick || !code) {
        code = '';
        box =
          target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
            ? { el: target, value: target.value }
            : null;
      }
      if (char !== null) code += char;
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}

'use client';

import { AicserAvatar } from '@/components/ui/AicserAvatar';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useUiText } from '@/lib/i18n/uiText';

/**
 * Aicser's mark while it is editing a file: the logo sits on the block (or cell) it is changing,
 * and a caret hangs under it. It follows that spot as the page scrolls.
 */
export function AicserCaret({ active, target }: Readonly<{ active: boolean; target: () => Element | null }>) {
  const uiText = useUiText();
  const [point, setPoint] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!active) {
      setPoint(null);
      return undefined;
    }
    const place = () => {
      const el = target();
      if (!el) return;
      const box = el.getBoundingClientRect();
      if (box.width === 0 && box.height === 0) return;
      setPoint({ x: box.left, y: Math.max(8, box.top) });
    };
    place();
    const timer = window.setInterval(place, 250);
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [active, target]);

  if (!active || !point || typeof document === 'undefined') return null;
  return createPortal(
    <div className="aicser-caret" style={{ left: point.x, top: point.y }} aria-hidden="true">
      <AicserAvatar size={22} active label={uiText("Aicser is editing")} />
      <span className="aicser-caret__bar" />
    </div>,
    document.body
  );
}

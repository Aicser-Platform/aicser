'use client';

import { useEffect } from 'react';

export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(el.isContentEditable);
}

/**
 * Shared Drive-style keyboard shortcuts:
 * - Space: trigger Quick Look (when not inside a form input or modal)
 * - Escape: clear selection or close active preview
 */
export function useQuickLookShortcuts({
  enabled = true,
  onQuickLook,
  onEscape,
}: {
  enabled?: boolean;
  onQuickLook?: () => void;
  onEscape?: () => void;
}) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === ' ' && onQuickLook) {
        e.preventDefault();
        onQuickLook();
      } else if (e.key === 'Escape' && onEscape) {
        onEscape();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, onQuickLook, onEscape]);
}

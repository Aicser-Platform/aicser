/** Index of the first item that differs between two lists (compared as saved), or -1 when equal. */
export function firstChange<T>(before: readonly T[], after: readonly T[]): number {
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    if (i >= before.length || i >= after.length) return Math.min(i, after.length - 1);
    if (JSON.stringify(before[i]) !== JSON.stringify(after[i])) return i;
  }
  return -1;
}

/** Briefly marks an element as just changed by Aicser and brings it into view. */
export function flashChanged(el: Element | null | undefined, className = 'ai-just-changed'): void {
  if (!(el instanceof HTMLElement)) return;
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove(className);
  // Restart the animation when the same block changes twice.
  void el.offsetWidth;
  el.classList.add(className);
  window.setTimeout(() => el.classList.remove(className), 2600);
}

let wanted = false;

/** Opens the recorder's dialog, also when the recorder itself is still loading. */
export function openRecorder(): void {
  wanted = true;
  window.dispatchEvent(new CustomEvent('open-recorder'));
}

/** Whether it was asked for before it was ready. */
export function askedFor(): boolean {
  const was = wanted;
  wanted = false;
  return was;
}

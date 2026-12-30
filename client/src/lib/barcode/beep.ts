/** The counter's two sounds: added, and not found. Phones allow sound only after a tap, so call ``allowBeep`` in one. */
let audio: AudioContext | null = null;

export function allowBeep(): void {
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') void audio.resume();
  } catch {
    /* no sound here: the screen says it too */
  }
}

export function beep(ok: boolean): void {
  allowBeep();
  navigator.vibrate?.(ok ? 60 : [80, 60, 80]);
  if (!audio || audio.state !== 'running') return;
  const [tone, volume] = [audio.createOscillator(), audio.createGain()];
  const length = ok ? 0.09 : 0.35;
  tone.type = ok ? 'sine' : 'square';
  tone.frequency.value = ok ? 1800 : 220;
  volume.gain.setValueAtTime(ok ? 0.25 : 0.12, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + length);
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + length);
}

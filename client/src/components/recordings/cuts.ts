/** Stretches left out of playback. The video itself is never changed. */
export type Cut = [number, number];

export function addCut(cuts: Cut[], from: number, to: number): Cut[] {
  const all = [...cuts, [Math.round(Math.min(from, to)), Math.round(Math.max(from, to))] as Cut].filter(([a, b]) => b - a >= 100).sort((a, b) => a[0] - b[0]);
  const out: Cut[] = [];
  for (const c of all) {
    const last = out[out.length - 1];
    if (last && c[0] <= last[1] + 50) last[1] = Math.max(last[1], c[1]);
    else out.push([c[0], c[1]]);
  }
  return out;
}

/** Where playback goes on when it is inside a cut. */
export function skipTo(ms: number, cuts: Cut[]): number | null {
  const inside = cuts.find(([a, b]) => ms >= a && ms < b);
  return inside ? inside[1] : null;
}

export function watchable(durationMs: number, cuts: Cut[]): number {
  return Math.max(0, durationMs - cuts.reduce((sum, [a, b]) => sum + (Math.min(b, durationMs) - Math.min(a, durationMs)), 0));
}

/** Quiet stretches to leave out, from what was said: gaps between pieces of at least ``gapMs``, with a little kept around the words. */
export function silences(segments: { at_ms: number; end_ms: number }[], durationMs: number, gapMs = 10_000, keepMs = 1000): Cut[] {
  const said = [...segments].sort((a, b) => a.at_ms - b.at_ms);
  if (!said.length) return [];
  const out: Cut[] = [];
  let at = 0;
  for (const s of [...said, { at_ms: durationMs, end_ms: durationMs }]) {
    if (s.at_ms - at >= gapMs) out.push([at === 0 ? 0 : at + keepMs, s.at_ms === durationMs ? durationMs : s.at_ms - keepMs]);
    at = Math.max(at, s.end_ms);
  }
  return out.filter(([a, b]) => b > a);
}

/** Captions for the player. */
export function vtt(segments: { at_ms: number; end_ms: number; text: string }[]): string {
  const stamp = (ms: number) => new Date(ms).toISOString().slice(11, 23);
  return ['WEBVTT', '', ...segments.flatMap((s) => [`${stamp(s.at_ms)} --> ${stamp(s.end_ms)}`, s.text.replace(/-->/g, '→'), ''])].join('\n');
}

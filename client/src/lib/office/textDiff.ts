/** What changed between two versions of a text, by line and then by word. */
export interface DiffPart {
  kind: 'same' | 'added' | 'removed';
  text: string;
}

function lcs(a: string[], b: string[]): DiffPart[] {
  // The same start and end are common; the rest is compared in full.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const x = a.slice(start, a.length - end);
  const y = b.slice(start, b.length - end);
  const middle: DiffPart[] = [];
  if (x.length * y.length > 4_000_000) {
    x.forEach((text) => middle.push({ kind: 'removed', text }));
    y.forEach((text) => middle.push({ kind: 'added', text }));
  } else {
    const w = y.length + 1;
    const t = new Uint32Array((x.length + 1) * w);
    for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) t[i * w + j] = x[i] === y[j] ? t[(i + 1) * w + j + 1]! + 1 : Math.max(t[(i + 1) * w + j]!, t[i * w + j + 1]!);
    let i = 0;
    let j = 0;
    while (i < x.length || j < y.length) {
      if (i < x.length && j < y.length && x[i] === y[j]) {
        middle.push({ kind: 'same', text: x[i]! });
        i += 1;
        j += 1;
      } else if (j >= y.length || (i < x.length && t[(i + 1) * w + j]! >= t[i * w + j + 1]!)) middle.push({ kind: 'removed', text: x[i++]! });
      else middle.push({ kind: 'added', text: y[j++]! });
    }
  }
  return [...a.slice(0, start).map((text): DiffPart => ({ kind: 'same', text })), ...middle, ...a.slice(a.length - end).map((text): DiffPart => ({ kind: 'same', text }))];
}

const join = (parts: DiffPart[], glue: string): DiffPart[] => {
  const out: DiffPart[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last?.kind === p.kind) last.text += glue + p.text;
    else out.push({ ...p });
  }
  return out;
};

const words = (s: string): string[] => s.match(/\s+|[^\s]+/gu) ?? [];

/** One entry per line: unchanged, added, removed, or changed (with the words that did). */
export function diffLines(before: string, after: string): DiffPart[][] {
  const lines = lcs(before.split('\n'), after.split('\n'));
  const out: DiffPart[][] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const run: DiffPart[] = [];
    while (i < lines.length && lines[i]!.kind !== 'same') run.push(lines[i++]!);
    const removed = run.filter((r) => r.kind === 'removed');
    const added = run.filter((r) => r.kind === 'added');
    const pairs = Math.min(removed.length, added.length);
    for (let k = 0; k < pairs; k += 1) out.push(join(lcs(words(removed[k]!.text), words(added[k]!.text)), ''));
    removed.slice(pairs).forEach((r) => out.push([r]));
    added.slice(pairs).forEach((r) => out.push([r]));
    if (i < lines.length) out.push([lines[i]!]);
  }
  return out;
}

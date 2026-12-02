/**
 * Browsers write WebM recordings without a duration, so players show no length and can't seek. This writes it into the
 * file's first piece: the Info element gets a Duration (milliseconds, the recorder's own time scale). Anything
 * unexpected is returned as it came.
 */
const INFO = [0x15, 0x49, 0xa9, 0x66];
const DURATION = [0x44, 0x89];

function find(bytes: Uint8Array, id: number[], from: number, to: number): number {
  for (let i = from; i <= to - id.length; i += 1) {
    if (id.every((b, k) => bytes[i + k] === b)) return i;
  }
  return -1;
}

/** An EBML size: its value and how many bytes it takes. */
export function readSize(bytes: Uint8Array, at: number): { value: number; length: number } | null {
  const first = bytes[at];
  if (!first) return null;
  const length = Math.clz32(first) - 24 + 1;
  if (length > 8 || at + length > bytes.length) return null;
  let value = first & (0xff >> length);
  for (let i = 1; i < length; i += 1) value = value * 256 + bytes[at + i];
  return { value, length };
}

export function withDuration(first: Uint8Array<ArrayBuffer>, durationMs: number): Uint8Array<ArrayBuffer> {
  if (first[0] !== 0x1a || first[1] !== 0x45 || first[2] !== 0xdf || first[3] !== 0xa3) return first; // not WebM
  const info = find(first, INFO, 0, Math.min(first.length, 4096));
  if (info < 0) return first;
  const size = readSize(first, info + 4);
  if (!size) return first;
  const start = info + 4 + size.length;
  const end = start + size.value;
  if (end > first.length || size.value > 1024) return first;
  const value = new Uint8Array(8);
  new DataView(value.buffer).setFloat64(0, durationMs);
  const existing = find(first, DURATION, start, end);
  if (existing >= 0 && first[existing + 2] === 0x88) {
    const out = first.slice();
    out.set(value, existing + 3);
    return out;
  }
  if (existing >= 0) return first;
  const added = 3 + 8;
  const total = size.value + added;
  // The size written over eight bytes: 0x01 then seven bytes of value.
  const header = new Uint8Array(8);
  new DataView(header.buffer).setUint32(4, total);
  header[0] = 0x01;
  const out = new Uint8Array(first.length + added + (8 - size.length));
  out.set(first.subarray(0, info + 4), 0);
  out.set(header, info + 4);
  out.set(first.subarray(start, end), info + 12);
  out.set([...DURATION, 0x88, ...value], info + 12 + size.value);
  out.set(first.subarray(end), info + 12 + total);
  return out;
}

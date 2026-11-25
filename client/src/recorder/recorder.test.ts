import { describe, expect, it, vi } from 'vitest';
import { describeClick } from './clicks';
import { bubbleBox } from './composite';
import { pickType } from './engine';
import { difference, ScreenWatcher } from './screens';
import { PART_BYTES, PartUploader } from './upload';
import { hasSound, wav } from './voice';
import { readSize, withDuration } from './webm';

const now = () => Promise.resolve();

describe('keeping the video safe while it is recorded', () => {
  it('sends pieces in order and tries again until they arrive', async () => {
    const sent: number[] = [];
    let drops = 2;
    const up = new PartUploader(async (n) => {
      if (n === 1 && drops) {
        drops -= 1;
        throw new Error('network');
      }
      sent.push(n);
    }, 'video/webm', now);
    up.add(new Blob([new Uint8Array(PART_BYTES)]));
    up.add(new Blob([new Uint8Array(PART_BYTES)]));
    up.add(new Blob(['end']));
    await up.done();
    expect(sent).toEqual([0, 1, 2]);
  });

  it('sends the first piece again once the length is known', async () => {
    const pieces: string[] = [];
    const up = new PartUploader(async (n, piece) => { pieces.push(`${n}:${await piece.text()}`); }, 'video/webm', now);
    up.add(new Blob(['abc']));
    up.flush();
    up.replaceFirst(async () => new Blob(['ABC']));
    await up.done();
    expect(pieces).toEqual(['0:abc', '0:ABC']);
  });

  it('says so when a piece will never be taken, or the network stays away', async () => {
    const refused = new PartUploader(async () => { throw Object.assign(new Error('too large'), { status: 413 }); }, 'video/webm', now);
    refused.add(new Blob(['x']));
    await expect(refused.done()).rejects.toThrow('too large');
    const send = vi.fn(async () => { throw new Error('network'); });
    const offline = new PartUploader(send, 'video/webm', now, 3);
    offline.add(new Blob(['x']));
    await expect(offline.done()).rejects.toThrow('offline');
    expect(send).toHaveBeenCalledTimes(3);
  });
});

describe('the length written into a WebM file', () => {
  // EBML header, a Segment of unknown size, Info { TimecodeScale 1000000 }, then a Cluster.
  const file = new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
    0x15, 0x49, 0xa9, 0x66, 0x87, 0x2a, 0xd7, 0xb1, 0x83, 0x0f, 0x42, 0x40, 0x1f, 0x43, 0xb6, 0x75]);

  it('adds the duration and leaves the rest as it was', () => {
    const out = withDuration(file, 61_500);
    const size = readSize(out, 21)!;
    expect(size).toEqual({ value: 7 + 11, length: 8 });
    const info = out.subarray(29, 29 + size.value);
    expect([...info.subarray(0, 7)]).toEqual([...file.subarray(22, 29)]);
    expect([...info.subarray(7, 10)]).toEqual([0x44, 0x89, 0x88]);
    expect(new DataView(info.buffer, info.byteOffset + 10, 8).getFloat64(0)).toBe(61_500);
    expect([...out.subarray(29 + size.value)]).toEqual([0x1f, 0x43, 0xb6, 0x75]);
    expect([...withDuration(out, 5)].length).toBe(out.length); // written over, not added twice
  });

  it('returns anything else untouched', () => {
    const mp4 = new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]);
    expect(withDuration(mp4, 5)).toBe(mp4);
    expect(withDuration(file.slice(0, 20), 5).length).toBe(20);
  });
});

describe('noticing steps', () => {
  const screen = (v: number) => new Uint8Array(100).fill(v);

  it('keeps a screen once it settles, and not again until it really changes', () => {
    const w = new ScreenWatcher();
    expect([w.look(screen(10)), w.look(screen(10)), w.look(screen(10)), w.look(screen(200)), w.look(screen(200)), w.look(screen(203))]).toEqual([false, true, false, false, true, false]);
    expect(difference(screen(1), screen(100))).toBe(1);
  });

  it('names what was clicked, never what was typed, and ignores the recorder', () => {
    document.body.innerHTML = `<button id="a"><svg></svg> Save  report </button><label for="i">Password</label><input id="i" type="password" value="hunter2">
      <div data-recorder><button id="r">Stop</button></div><p id="p">text</p><button id="n" aria-label="Close"><i></i></button>`;
    const at = (id: string) => describeClick(document.getElementById(id));
    expect(at('a')).toEqual({ kind: 'click', name: 'Save report' });
    expect(at('i')).toEqual({ kind: 'fill', name: 'Password' });
    expect(at('n')).toEqual({ kind: 'click', name: 'Close' });
    expect([at('r'), at('p')]).toEqual([null, null]);
  });
});

describe('small things', () => {
  it('records WebM where it can, MP4 where it must', () => {
    expect(pickType((t) => t.includes('mp4'))).toContain('video/mp4');
    expect(pickType(() => true)).toContain('webm');
    expect(pickType(() => false)).toBeUndefined();
  });
  it('keeps the camera inside the picture, in its corner', () => {
    for (const corner of ['tl', 'tr', 'bl', 'br'] as const) {
      const b = bubbleBox(1920, 1080, { corner, size: 'l' });
      expect(b.x).toBeGreaterThan(0);
      expect(b.x + b.d).toBeLessThan(1920);
      expect(b.y + b.d).toBeLessThan(1080);
    }
  });
  it('does not send silence', async () => {
    expect(hasSound(new Float32Array(16_000))).toBe(false);
    expect(hasSound(Float32Array.from({ length: 16_000 }, (_, i) => Math.sin(i / 5) * 0.3))).toBe(true);
    expect((await wav(new Float32Array(10)).text()).slice(0, 4)).toBe('RIFF');
  });
});

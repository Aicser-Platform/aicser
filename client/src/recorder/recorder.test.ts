import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { besidePart, boxInPart, inPart, shaped } from './areas';
import { dragBox } from './BoxEditor';
import { clickBox, describeClick } from './clicks';
import { alphaOf } from './camera';
import { bubbleBox, drawFrame, easeZoom, partSize, RING_MS, ZOOM, zoomed } from './composite';
import { pickType } from './engine';
import { changedBox, difference, roomy, ScreenWatcher, SMALL_H, SMALL_W } from './screens';
import { watchTab } from './tabs';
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
      const b = bubbleBox(1920, 1080, { corner, size: 'l', shape: 'wide' });
      expect(b.x).toBeGreaterThan(0);
      expect(b.x + b.w).toBeLessThan(1920);
      expect(b.y + b.h).toBeLessThan(1080);
    }
  });
  it('does not send silence', async () => {
    expect(hasSound(new Float32Array(16_000))).toBe(false);
    expect(hasSound(Float32Array.from({ length: 16_000 }, (_, i) => Math.sin(i / 5) * 0.3))).toBe(true);
    expect((await wav(new Float32Array(10)).text()).slice(0, 4)).toBe('RIFF');
  });
});

describe('the part of a picture that matters', () => {
  it('is where the screen changed, with room around it, or all of it when most changed', () => {
    const a = new Uint8Array(SMALL_W * SMALL_H);
    const b = a.slice();
    for (let y = 10; y < 14; y += 1) for (let x = 30; x < 36; x += 1) b[y * SMALL_W + x] = 200;
    const box = changedBox(a, b)!;
    expect(box.x).toBeLessThanOrEqual(30 / SMALL_W);
    expect(box.x + box.w).toBeGreaterThanOrEqual(36 / SMALL_W);
    expect(box.w).toBeGreaterThanOrEqual(0.3);
    expect(changedBox(a, a)).toBeNull();
    expect(changedBox(a, a.map(() => 255))).toBeNull();
  });
  it('stays inside the picture', () => {
    const edge = roomy({ x: 0.97, y: 0.97, w: 0.03, h: 0.03 })!;
    expect(edge.x + edge.w).toBeLessThanOrEqual(1.0001);
    expect(roomy({ x: 0, y: 0, w: 0.95, h: 0.9 })).toBeNull();
  });
  it('is the dialog or form around a click, not the whole page', () => {
    document.body.innerHTML = '<main><div role="dialog" id="d"><button id="b">Save</button></div></main>';
    const at = (el: Element, r: Partial<DOMRect>) => { el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 0, height: 0, ...r }) as DOMRect; };
    at(document.getElementById('d')!, { left: 100, top: 100, width: 400, height: 300 });
    at(document.getElementById('b')!, { left: 400, top: 350, width: 60, height: 30 });
    const box = clickBox(document.getElementById('b'))!;
    expect(box.x * window.innerWidth).toBeLessThan(100);
    expect((box.x + box.w) * window.innerWidth).toBeGreaterThan(500);
  });
  it('moves and resizes without leaving the picture', () => {
    const b = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    expect(dragBox(b, 'move', 5, -5)).toEqual({ x: 0.6, y: 0, w: 0.4, h: 0.4 });
    expect(dragBox(b, 'e', -5, 0).w).toBeCloseTo(0.03);
    const nw = dragBox(b, 'nw', -5, -5);
    expect([nw.x, nw.y]).toEqual([0, 0]);
    expect(nw.w).toBeCloseTo(0.6);
  });
});

describe('the part of the screen that is recorded', () => {
  it('can be a shape, in the middle and as large as fits', () => {
    expect(shaped('whole', 1920, 1080)).toBeNull();
    expect(shaped('16:9', 1920, 1080)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    const tall = shaped('9:16', 1920, 1080)!;
    expect((tall.w * 1920) / (tall.h * 1080)).toBeCloseTo(9 / 16);
    expect(tall.x * 2 + tall.w).toBeCloseTo(1);
    const square = shaped('1:1', 800, 1600)!;
    expect(square.w).toBe(1);
    expect(square.h * 1600).toBeCloseTo(800);
  });
  it('makes a video with even sides', () => {
    expect(partSize(1001, 701, { x: 0, y: 0, w: 0.5, h: 0.5 })).toEqual({ w: 500, h: 350 });
    expect(partSize(1921, 1081, null)).toEqual({ w: 1920, h: 1080 });
  });
  it('knows where a click is in it, and leaves out clicks outside it', () => {
    const part = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
    expect(inPart({ x: 0.75, y: 0.25 }, part)).toEqual({ x: 0.5, y: 0.5 });
    expect(inPart({ x: 0.2, y: 0.2 }, part)).toBeNull();
    expect(boxInPart({ x: 0.4, y: 0.1, w: 0.2, h: 0.1 }, part)).toEqual({ x: 0, y: 0.2, w: expect.closeTo(0.2), h: expect.closeTo(0.2) });
    expect(boxInPart({ x: 0, y: 0.8, w: 0.1, h: 0.1 }, part)).toBeNull();
  });
  it('leaves room for the controls outside it when there is some', () => {
    expect(besidePart(null, 900)).toBeNull();
    expect(besidePart({ x: 0, y: 0.1, w: 1, h: 0.9 }, 900)).toBe('top');
    expect(besidePart({ x: 0, y: 0, w: 1, h: 0.9 }, 900)).toBe('bottom');
    expect(besidePart({ x: 0, y: 0, w: 1, h: 1 }, 900)).toBeNull();
  });
  it('is drawn with rings at clicks, from nothing but what it is given (it also runs in a worker)', () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_, name: string) => (...a: unknown[]) => calls.push(`${name}:${a.filter((v) => typeof v === 'number').join(',')}`), set: () => true });
    const alone = new Function(`return (${drawFrame.toString()})`)() as typeof drawFrame;
    alone(ctx as CanvasRenderingContext2D, 500, 250, {} as CanvasImageSource, 1000, 500, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 }, null, 0, 0, null, [{ x: 0.75, y: 0.75, at: 0 }, { x: 0, y: 0, at: -9999 }], 100, RING_MS, bubbleBox, null);
    expect(calls.find((c) => c.startsWith('drawImage'))).toBe('drawImage:500,250,500,250,0,0,500,250');
    expect(calls.filter((c) => c.startsWith('arc:250,125'))).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith('arc'))).toHaveLength(1);
  });
});

describe('zoom, backgrounds and the camera', () => {
  it('moves in on a place without showing anything outside the area, and out again', () => {
    const v = zoomed({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 2, 0.21, 0.69);
    expect(v).toEqual({ w: 0.25, h: 0.25, x: 0.2, y: expect.closeTo(0.45) });
    const zoom = { z: 1, x: 0.5, y: 0.5, to: { z: ZOOM, x: 0.9, y: 0.1 } };
    let steps = 0;
    while (easeZoom(zoom, 33) && steps < 200) steps += 1;
    expect(zoom.z).toBe(ZOOM);
    expect(steps).toBeGreaterThan(5);
    expect(steps).toBeLessThan(60);
    zoom.to = { z: 1, x: 0.5, y: 0.5 };
    while (easeZoom(zoom, 33) && steps < 400) steps += 1;
    expect(zoom).toMatchObject({ z: 1, x: expect.closeTo(0.9) });
  });
  it('draws the screen inside the background', () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_, name: string) => (...a: unknown[]) => {
      calls.push(`${name}:${a.filter((v) => typeof v === 'number').map((n) => Math.round(n as number)).join(',')}`);
      return { addColorStop: () => undefined };
    }, set: () => true });
    drawFrame(ctx as CanvasRenderingContext2D, 1000, 500, {} as CanvasImageSource, 1000, 500, null, null, 0, 0, null, [], 0, RING_MS, bubbleBox, ['#fff', '#000']);
    expect(calls).toContain('fillRect:0,0,1000,500');
    expect(calls.find((c) => c.startsWith('drawImage'))).toBe('drawImage:0,0,1000,500,60,30,880,440');
  });
  it('keeps the person and softens the edge', () => {
    expect([alphaOf(0), alphaOf(0.3), alphaOf(1)]).toEqual([0, 0, 255]);
    expect(alphaOf(0.55)).toBeGreaterThan(80);
    expect(alphaOf(0.55)).toBeLessThan(180);
  });
  it('never sends anything about the camera anywhere', () => {
    const bundle = readFileSync(resolve(process.cwd(), 'node_modules/@mediapipe/tasks-vision/vision_bundle.mjs'), 'utf8');
    expect(bundle).not.toMatch(/odml\.pa|clearcut|sendBeacon|\/v1\/log/);
  });
});

describe('clicks in the filmed tab', () => {
  it('are told with their place and the control, and never the recorder’s own', () => {
    document.body.innerHTML = '<button id="b">Save</button><div data-recorder><button id="own">Stop</button></div>';
    const seen: string[] = [];
    const press = vi.fn();
    const stop = watchTab('this', press, (c) => seen.push(`${c.kind}:${c.name}:${c.x}`));
    document.getElementById('b')!.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    document.getElementById('b')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1, clientX: window.innerWidth / 2 }));
    document.getElementById('own')!.click();
    expect(press).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['click:Save:0.5']);
    stop();
    document.getElementById('b')!.click();
    expect(seen).toHaveLength(1);
  });
  it('count a menu that opens on the press, and not a drag', async () => {
    document.body.innerHTML = '<button id="b">New</button><button id="s">Slide</button>';
    const seen: string[] = [];
    const stop = watchTab('this', () => undefined, (c) => seen.push(c.name));
    const send = (el: Element, type: string, x: number) => el.dispatchEvent(Object.assign(new Event(type, { bubbles: true }), { clientX: x, clientY: 5 }));
    send(document.getElementById('b')!, 'pointerdown', 10);
    send(document.body, 'pointerup', 11); // the menu covers the button: no click follows
    await new Promise((r) => setTimeout(r, 90));
    send(document.getElementById('s')!, 'pointerdown', 10);
    send(document.body, 'pointerup', 200);
    await new Promise((r) => setTimeout(r, 90));
    document.getElementById('b')!.click();
    expect(seen).toEqual(['New', 'New']);
    stop();
  });
});

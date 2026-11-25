/**
 * What is recorded, in one video track: a part of the screen, clicks shown on it, the camera in a round bubble over it.
 *
 * Runs in a worker where the browser offers track processors (Chrome, Edge), because a page in the background is not
 * painted: the person is in another window while recording. Elsewhere a canvas is drawn from a worker's clock.
 */
import type { Box, Bubble } from './types';

export interface Composite {
  track: MediaStreamTrack;
  setBubble: (b: Bubble | null) => void;
  /** The part of the screen that is recorded (null: all of it). */
  setPart: (part: Box | null) => void;
  /** Shows a click at this place of the whole screen. */
  ring: (x: number, y: number) => void;
  stop: () => void;
}

/** Where the bubble goes on a picture of this size. */
export function bubbleBox(w: number, h: number, b: Bubble): { x: number; y: number; d: number } {
  const d = Math.round(Math.min(w, h) * { s: 0.16, m: 0.24, l: 0.34 }[b.size]);
  const gap = Math.round(Math.min(w, h) * 0.03);
  return {
    d,
    x: b.corner === 'bl' || b.corner === 'tl' ? gap : w - d - gap,
    y: b.corner === 'tl' || b.corner === 'tr' ? gap : h - d - gap,
  };
}

/** The size of the video: the chosen part of the picture, in even numbers (encoders need them). */
export function partSize(w: number, h: number, part: Box | null): { w: number; h: number } {
  const even = (n: number) => Math.max(2, Math.round(n) - (Math.round(n) % 2));
  return { w: even(w * (part ? part.w : 1)), h: even(h * (part ? part.h : 1)) };
}

export const RING_MS = 700;

/** A click, shown as a ring that grows and fades. */
export interface Ring {
  x: number;
  y: number;
  at: number;
}

// Also runs inside the worker, from its own text: it may use nothing but its arguments.
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  screen: CanvasImageSource,
  sw: number,
  sh: number,
  part: Box | null,
  cam: CanvasImageSource | null,
  camW: number,
  camH: number,
  bubble: Bubble | null,
  rings: Ring[],
  now: number,
  ringMs: number,
  place: typeof bubbleBox,
): void {
  const px = part ? part.x : 0;
  const py = part ? part.y : 0;
  const pw = part ? part.w : 1;
  const ph = part ? part.h : 1;
  ctx.drawImage(screen, px * sw, py * sh, pw * sw, ph * sh, 0, 0, w, h);
  for (const ring of rings) {
    const age = (now - ring.at) / ringMs;
    if (age < 0 || age >= 1) continue;
    const x = ((ring.x - px) / pw) * w;
    const y = ((ring.y - py) / ph) * h;
    const size = Math.max(10, Math.min(w, h) * 0.012);
    ctx.beginPath();
    ctx.arc(x, y, size * (1 + age * 1.8), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(225,29,72,' + 0.28 * (1 - age) + ')';
    ctx.fill();
    ctx.lineWidth = Math.max(2, size * 0.28);
    ctx.strokeStyle = 'rgba(225,29,72,' + 0.95 * (1 - age) + ')';
    ctx.stroke();
  }
  if (!cam || !bubble || !camW) return;
  const b = place(w, h, bubble);
  const side = Math.min(camW, camH);
  ctx.save();
  ctx.beginPath();
  ctx.arc(b.x + b.d / 2, b.y + b.d / 2, b.d / 2, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  ctx.translate(b.x + b.d, b.y);
  ctx.scale(-1, 1);
  ctx.drawImage(cam, (camW - side) / 2, (camH - side) / 2, side, side, 0, 0, b.d, b.d);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(b.x + b.d / 2, b.y + b.d / 2, b.d / 2, 0, Math.PI * 2);
  ctx.lineWidth = Math.max(2, b.d * 0.02);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.stroke();
}

// Without a camera, a screen that stands still sends nothing: what is there is drawn again, so the video keeps its
// length and a click's ring still moves.
const workerCode = () => `
const place = ${bubbleBox.toString()};
const size = ${partSize.toString()};
const paint = ${drawFrame.toString()};
let bubble = null, part = null, rings = [], screen = null, cam = null, canvas = null, ctx = null, writer = null;
let stopped = false, last = -1, lastAt = 0, busy = false;
const draw = async (timestamp) => {
  if (!screen || stopped || busy) return;
  busy = true;
  const sw = screen.displayWidth, sh = screen.displayHeight, to = size(sw, sh, part), now = performance.now();
  if (!canvas || canvas.width !== to.w || canvas.height !== to.h) { canvas = new OffscreenCanvas(to.w, to.h); ctx = canvas.getContext('2d', { alpha: false }); }
  rings = rings.filter((r) => now - r.at < ${RING_MS});
  paint(ctx, to.w, to.h, screen, sw, sh, part, cam, cam ? cam.displayWidth : 0, cam ? cam.displayHeight : 0, bubble, rings, now, ${RING_MS}, place);
  last = Math.max(timestamp, last + 1);
  lastAt = now;
  const frame = new VideoFrame(canvas, { timestamp: last });
  try { await writer.write(frame); } catch { frame.close(); stopped = true; }
  busy = false;
};
const again = () => { if (last >= 0) draw(last + (performance.now() - lastAt) * 1000); };
onmessage = async (e) => {
  const m = e.data;
  if ('bubble' in m) { bubble = m.bubble; return; }
  if ('part' in m) { part = m.part; return; }
  if (m.ring) { rings.push({ x: m.ring.x, y: m.ring.y, at: performance.now() }); return; }
  if (m.stop) { stopped = true; if (screen) screen.close(); if (cam) cam.close(); return; }
  bubble = m.first;
  part = m.firstPart;
  writer = m.out.getWriter();
  setInterval(() => { const wait = performance.now() - lastAt; if (wait > (rings.length ? 30 : 250)) again(); }, 30);
  (async () => {
    const reader = m.screen.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || stopped) { if (value) value.close(); break; }
      if (screen) screen.close();
      screen = value;
      if (!m.cam) await draw(value.timestamp);
    }
  })();
  if (!m.cam) return;
  const cams = m.cam.getReader();
  for (;;) {
    const { done, value } = await cams.read();
    if (done || stopped) { if (value) value.close(); break; }
    if (cam) cam.close();
    cam = value;
    await draw(value.timestamp);
  }
};`;

const CLOCK = `let t; onmessage = (e) => { clearInterval(t); if (e.data) t = setInterval(() => postMessage(0), e.data); };`;

function worker(code: string): Worker {
  const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
  const w = new Worker(url);
  URL.revokeObjectURL(url);
  return w;
}

/** A timer that keeps its pace while this page is in the background. Returns how to stop it. */
export function steadyTimer(everyMs: number, tick: () => void): () => void {
  const w = worker(CLOCK);
  w.onmessage = tick;
  w.postMessage(everyMs);
  return () => w.terminate();
}

type Processor = new (init: { track: MediaStreamTrack }) => { readable: ReadableStream };
type Generator = new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream };

/** The video that is recorded: the chosen part of the screen, the camera over it, and a ring at each click. */
export function composite(screen: MediaStreamTrack, camera: MediaStreamTrack | null, first: Bubble, fps: number, firstPart: Box | null = null): Composite {
  const g = globalThis as unknown as { MediaStreamTrackProcessor?: Processor; MediaStreamTrackGenerator?: Generator };
  if (g.MediaStreamTrackProcessor && g.MediaStreamTrackGenerator) {
    const out = new g.MediaStreamTrackGenerator({ kind: 'video' });
    const s = new g.MediaStreamTrackProcessor({ track: screen }).readable;
    const c = camera ? new g.MediaStreamTrackProcessor({ track: camera }).readable : null;
    const w = worker(workerCode());
    w.postMessage({ screen: s, cam: c, out: out.writable, first, firstPart }, [s, c, out.writable].filter(Boolean) as unknown as Transferable[]);
    return {
      track: out,
      setBubble: (bubble) => w.postMessage({ bubble }),
      setPart: (part) => w.postMessage({ part }),
      ring: (x, y) => w.postMessage({ ring: { x, y } }),
      stop: () => {
        w.postMessage({ stop: true });
        out.stop();
        setTimeout(() => w.terminate(), 500);
      },
    };
  }
  const video = (track: MediaStreamTrack) => {
    const el = document.createElement('video');
    el.muted = true;
    el.playsInline = true;
    el.srcObject = new MediaStream([track]);
    void el.play();
    return el;
  };
  const a = video(screen);
  const b = camera ? video(camera) : null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  let bubble: Bubble | null = first;
  let part = firstPart;
  let rings: Ring[] = [];
  const stop = steadyTimer(Math.round(1000 / fps), () => {
    if (!ctx || !a.videoWidth) return;
    const to = partSize(a.videoWidth, a.videoHeight, part);
    if (canvas.width !== to.w || canvas.height !== to.h) Object.assign(canvas, { width: to.w, height: to.h });
    const now = performance.now();
    rings = rings.filter((r) => now - r.at < RING_MS);
    drawFrame(ctx, to.w, to.h, a, a.videoWidth, a.videoHeight, part, b, b?.videoWidth ?? 0, b?.videoHeight ?? 0, bubble, rings, now, RING_MS, bubbleBox);
  });
  const track = canvas.captureStream(fps).getVideoTracks()[0];
  return {
    track,
    setBubble: (next) => { bubble = next; },
    setPart: (next) => { part = next; },
    ring: (x, y) => { rings.push({ x, y, at: performance.now() }); },
    stop: () => {
      stop();
      track.stop();
      a.srcObject = null;
      if (b) b.srcObject = null;
    },
  };
}

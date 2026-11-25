/**
 * The camera in a round bubble over the screen, in one video track.
 *
 * Runs in a worker where the browser offers track processors (Chrome, Edge), because a page in the background is not
 * painted: the person is in another window while recording. Elsewhere a canvas is drawn from a worker's clock.
 */
import type { Bubble } from './types';

export interface Composite {
  track: MediaStreamTrack;
  setBubble: (b: Bubble | null) => void;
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

const DRAW = `
const box = ${bubbleBox.toString()};
function draw(ctx, w, h, screen, cam, camW, camH, bubble) {
  ctx.drawImage(screen, 0, 0, w, h);
  if (!cam || !bubble) return;
  const b = box(w, h, bubble);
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
}`;

const WORKER = `${DRAW}
let bubble = null, screen = null, canvas = null, ctx = null, stopped = false;
onmessage = async (e) => {
  if (e.data.bubble !== undefined) { bubble = e.data.bubble; return; }
  if (e.data.stop) { stopped = true; if (screen) screen.close(); return; }
  bubble = e.data.first;
  const writer = e.data.out.getWriter();
  (async () => {
    const reader = e.data.screen.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done || stopped) { if (value) value.close(); break; }
      if (screen) screen.close();
      screen = value;
    }
  })();
  const cams = e.data.cam.getReader();
  for (;;) {
    const { done, value } = await cams.read();
    if (done || stopped) { if (value) value.close(); break; }
    if (screen) {
      const w = screen.displayWidth & ~1, h = screen.displayHeight & ~1;
      if (!canvas || canvas.width !== w || canvas.height !== h) { canvas = new OffscreenCanvas(w, h); ctx = canvas.getContext('2d', { alpha: false }); }
      draw(ctx, w, h, screen, value, value.displayWidth, value.displayHeight, bubble);
      const frame = new VideoFrame(canvas, { timestamp: value.timestamp });
      try { await writer.write(frame); } catch { frame.close(); value.close(); break; }
    }
    value.close();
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

export function composite(screen: MediaStreamTrack, camera: MediaStreamTrack, first: Bubble, fps: number): Composite {
  const g = globalThis as unknown as { MediaStreamTrackProcessor?: Processor; MediaStreamTrackGenerator?: Generator };
  if (g.MediaStreamTrackProcessor && g.MediaStreamTrackGenerator) {
    const out = new g.MediaStreamTrackGenerator({ kind: 'video' });
    const s = new g.MediaStreamTrackProcessor({ track: screen }).readable;
    const c = new g.MediaStreamTrackProcessor({ track: camera }).readable;
    const w = worker(WORKER);
    w.postMessage({ screen: s, cam: c, out: out.writable, first }, [s, c, out.writable] as unknown as Transferable[]);
    return {
      track: out,
      setBubble: (bubble) => w.postMessage({ bubble }),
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
  const b = video(camera);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  let bubble: Bubble | null = first;
  const stop = steadyTimer(Math.round(1000 / fps), () => {
    if (!ctx || !a.videoWidth) return;
    const w = a.videoWidth & ~1;
    const h = a.videoHeight & ~1;
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    ctx.drawImage(a, 0, 0, w, h);
    if (!bubble || !b.videoWidth) return;
    const box = bubbleBox(w, h, bubble);
    const side = Math.min(b.videoWidth, b.videoHeight);
    ctx.save();
    ctx.beginPath();
    ctx.arc(box.x + box.d / 2, box.y + box.d / 2, box.d / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.translate(box.x + box.d, box.y);
    ctx.scale(-1, 1);
    ctx.drawImage(b, (b.videoWidth - side) / 2, (b.videoHeight - side) / 2, side, side, 0, 0, box.d, box.d);
    ctx.restore();
  });
  const track = canvas.captureStream(fps).getVideoTracks()[0];
  return {
    track,
    setBubble: (next) => { bubble = next; },
    stop: () => {
      stop();
      track.stop();
      a.srcObject = null;
      b.srcObject = null;
    },
  };
}

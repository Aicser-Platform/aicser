/**
 * The camera with something else behind the person: blurred, a colour or gradient, or their own picture. The person is
 * found on this computer (MediaPipe's selfie segmenter, served by Aicser); no picture leaves it.
 */
import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import { steadyTimer } from './composite';
import { paintOf } from './paints';

const PICTURE_KEY = 'aicser.recorder.picture';

export function ownPicture(): string | null {
  try {
    return localStorage.getItem(PICTURE_KEY);
  } catch {
    return null;
  }
}

/** Keeps a picture in this browser, small enough for it. */
export async function keepPicture(file: Blob): Promise<void> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 960 / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  localStorage.setItem(PICTURE_KEY, canvas.toDataURL('image/jpeg', 0.8));
}

let loading: Promise<ImageSegmenter> | null = null;

function segmenter(): Promise<ImageSegmenter> {
  loading ??= (async () => {
    const { ImageSegmenter: Seg } = await import('@mediapipe/tasks-vision');
    const files = { wasmLoaderPath: '/vision/vision_wasm_internal.js', wasmBinaryPath: '/vision/vision_wasm_internal.wasm' };
    const make = (delegate: 'GPU' | 'CPU') =>
      Seg.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/vision/selfie_segmenter.tflite', delegate },
        runningMode: 'VIDEO',
        outputCategoryMask: false,
        outputConfidenceMasks: true,
      });
    return make('GPU').catch(() => make('CPU'));
  })().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/** How much of a place is the person: a soft edge, and nothing of a doubtful background. */
export function alphaOf(confidence: number): number {
  const a = (confidence - 0.35) / 0.4;
  return Math.round(255 * Math.min(1, Math.max(0, a)));
}

export interface Camera {
  track: MediaStreamTrack;
  stop: () => void;
}

/** This camera with that background. With none, or where it can't be done, the camera as it is. */
export async function withBackground(camera: MediaStreamTrack, background: string): Promise<Camera> {
  const plain = { track: camera, stop: () => undefined };
  const paint = paintOf(background);
  const picture = background === 'picture' ? ownPicture() : null;
  if (background !== 'blur' && !paint && !picture) return plain;
  let seg: ImageSegmenter;
  let image: HTMLImageElement | null = null;
  try {
    seg = await segmenter();
    if (picture) {
      image = new Image();
      image.src = picture;
      await image.decode();
    }
  } catch {
    return plain;
  }
  const out = document.createElement('canvas');
  const ctx = out.getContext('2d');
  const maskCanvas = document.createElement('canvas');
  const maskCtx = maskCanvas.getContext('2d');
  const smallCanvas = document.createElement('canvas');
  const smallCtx = smallCanvas.getContext('2d');
  if (!ctx || !maskCtx || !smallCtx) return plain;

  let lastAt = 0;
  const draw = (frame: VideoFrame | HTMLVideoElement, w: number, h: number) => {
    if (out.width !== w || out.height !== h) Object.assign(out, { width: w, height: h });
    const at = Math.max(lastAt + 1, performance.now());
    lastAt = at;
    seg.segmentForVideo(frame, at, (result) => {
      const mask = result.confidenceMasks?.[result.confidenceMasks.length - 1];
      if (!mask) return;
      const values = mask.getAsFloat32Array();
      if (maskCanvas.width !== mask.width || maskCanvas.height !== mask.height) Object.assign(maskCanvas, { width: mask.width, height: mask.height });
      const pixels = maskCtx.createImageData(mask.width, mask.height);
      for (let i = 0; i < values.length; i += 1) pixels.data[i * 4 + 3] = alphaOf(values[i]);
      maskCtx.putImageData(pixels, 0, 0);
    });
    ctx.globalCompositeOperation = 'copy';
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(maskCanvas, 0, 0, w, h);
    ctx.globalCompositeOperation = 'source-in';
    ctx.drawImage(frame, 0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-over';
    if (image) {
      const fit = Math.max(w / image.width, h / image.height);
      ctx.drawImage(image, (w - image.width * fit) / 2, (h - image.height * fit) / 2, image.width * fit, image.height * fit);
    } else if (paint) {
      const fill = ctx.createLinearGradient(0, 0, w, h);
      fill.addColorStop(0, paint[0]);
      fill.addColorStop(1, paint[paint.length - 1]);
      ctx.fillStyle = fill;
      ctx.fillRect(0, 0, w, h);
    } else {
      // Blur that every browser has: made very small, then large again.
      Object.assign(smallCanvas, { width: 48, height: Math.max(1, Math.round((48 * h) / w)) });
      smallCtx.imageSmoothingQuality = 'high';
      smallCtx.drawImage(frame, 0, 0, smallCanvas.width, smallCanvas.height);
      ctx.drawImage(smallCanvas, 0, 0, w, h);
    }
    ctx.globalCompositeOperation = 'source-over';
  };

  type Reader = { readable: ReadableStream<VideoFrame> };
  const g = globalThis as unknown as {
    MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack; maxBufferSize?: number }) => Reader;
    MediaStreamTrackGenerator?: new (init: { kind: 'video' }) => MediaStreamTrack & { writable: WritableStream<VideoFrame> };
  };
  let stopped = false;
  if (g.MediaStreamTrackProcessor && g.MediaStreamTrackGenerator) {
    // Frames arrive and leave as data, so it goes on while the person is in another window.
    const made = new g.MediaStreamTrackGenerator({ kind: 'video' });
    const writer = made.writable.getWriter();
    const reader = new g.MediaStreamTrackProcessor({ track: camera, maxBufferSize: 1 }).readable.getReader();
    void (async () => {
      for (;;) {
        const { done, value } = await reader.read();
        if (done || stopped) {
          value?.close();
          break;
        }
        try {
          draw(value, value.displayWidth & ~1, value.displayHeight & ~1);
          await writer.write(new VideoFrame(out, { timestamp: value.timestamp }));
        } catch {
          if (made.readyState === 'ended') stopped = true;
        } finally {
          value.close();
        }
      }
    })();
    return {
      track: made,
      stop: () => {
        stopped = true;
        made.stop();
        void reader.cancel().catch(() => undefined);
      },
    };
  }
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.srcObject = new MediaStream([camera]);
  void video.play().catch(() => undefined);
  const end = steadyTimer(40, () => {
    if (video.videoWidth) draw(video, video.videoWidth & ~1, video.videoHeight & ~1);
  });
  const track = out.captureStream(25).getVideoTracks()[0];
  return {
    track,
    stop: () => {
      end();
      track.stop();
      video.srcObject = null;
    },
  };
}

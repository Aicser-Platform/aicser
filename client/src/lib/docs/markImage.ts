/** A person's mark as a picture: the paper around it made clear, trimmed to the ink, small enough to keep. */
export const MARK_W = 520;
export const MARK_H = 160;

/** Makes near-white paper clear (a photo or scan of a signature on paper); ink keeps its colour. */
export function clearPaper(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const light = Math.min(data[i], data[i + 1], data[i + 2]);
    if (light > 225) data[i + 3] = 0;
    else if (light > 175) data[i + 3] = Math.round((data[i + 3] * (225 - light)) / 50);
  }
}

/** The box around what isn't clear; null when nothing is there. */
export function inkBox(data: Uint8ClampedArray, w: number, h: number): { x: number; y: number; w: number; h: number } | null {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      if (data[(y * w + x) * 4 + 3] <= 24) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Draws a picture file (a signature, a stamp or a thumbprint) on the pad, its paper made clear. */
export async function drawPicture(canvas: HTMLCanvasElement, file: Blob): Promise<boolean> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 900 / Math.max(bitmap.width, bitmap.height));
  const work = document.createElement('canvas');
  work.width = Math.max(1, Math.round(bitmap.width * scale));
  work.height = Math.max(1, Math.round(bitmap.height * scale));
  const wctx = work.getContext('2d', { willReadFrequently: true });
  const ctx = canvas.getContext('2d');
  if (!wctx || !ctx) return false;
  wctx.drawImage(bitmap, 0, 0, work.width, work.height);
  bitmap.close();
  const pixels = wctx.getImageData(0, 0, work.width, work.height);
  clearPaper(pixels.data);
  wctx.putImageData(pixels, 0, 0);
  const box = inkBox(pixels.data, work.width, work.height);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!box) return false;
  const fit = Math.min((canvas.width - 16) / box.w, (canvas.height - 16) / box.h);
  const w = box.w * fit;
  const h = box.h * fit;
  ctx.drawImage(work, box.x, box.y, box.w, box.h, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
  return true;
}

/** The mark as a PNG the server takes, trimmed to the ink. Null when nothing was drawn. */
export function markPng(canvas: HTMLCanvasElement, limit = 170_000): string | null {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const box = ctx ? inkBox(ctx.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height) : null;
  if (!box) return null;
  for (const scale of [1, 0.75, 0.5, 0.35]) {
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round((box.w + 8) * scale));
    out.height = Math.max(1, Math.round((box.h + 8) * scale));
    out.getContext('2d')?.drawImage(canvas, box.x - 4, box.y - 4, box.w + 8, box.h + 8, 0, 0, out.width, out.height);
    const url = out.toDataURL('image/png');
    if (url.length <= limit) return url;
  }
  return null;
}

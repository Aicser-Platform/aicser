// Several pictures for one question (screenshots pasted or dropped together): the chat sends one file, so they are
// laid out on one contact sheet, numbered and named, the way a person would print them on a page. The labels are
// drawn on the sheet, so the AI can say "picture 3" and the person knows which file that was.

import { isHeic, stripPictureMetadata } from './pictureMetadata';

/** Pictures one sheet holds (3 × 3): more stay readable only as separate questions. */
export const PER_SHEET = 9;
/** A sheet's cell (the picture fits inside, under its label). */
export const CELL = 600;
export const LABEL = 36;
export const GAP = 12;

export interface Cell {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Columns and rows for ``count`` pictures: as square as it can be, wider than tall. */
export function grid(count: number): { columns: number; rows: number } {
  const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
  return { columns, rows: Math.max(1, Math.ceil(count / columns)) };
}

/** Where a picture of ``width`` × ``height`` sits in its cell: fitted, centred, never enlarged. */
export function fitInCell(width: number, height: number, cell: Cell): Cell {
  const room = { w: cell.width, h: cell.height - LABEL };
  const scale = Math.min(1, room.w / Math.max(1, width), room.h / Math.max(1, height));
  const w = Math.round(width * scale);
  const h = Math.round(height * scale);
  return {
    x: cell.x + Math.round((room.w - w) / 2),
    y: cell.y + LABEL + Math.round((room.h - h) / 2),
    width: w,
    height: h,
  };
}

/** The sheet's size and each cell, left to right, top to bottom. */
export function sheetLayout(count: number): { width: number; height: number; cells: Cell[] } {
  const { columns, rows } = grid(count);
  const cells = Array.from({ length: count }, (_, i) => ({
    x: GAP + (i % columns) * (CELL + GAP),
    y: GAP + Math.floor(i / columns) * (CELL + GAP),
    width: CELL,
    height: CELL,
  }));
  return { width: GAP + columns * (CELL + GAP), height: GAP + rows * (CELL + GAP), cells };
}

/** The label over picture ``n``: "3 · name.png", shortened when long. */
export function tileLabel(n: number, name: string): string {
  const label = `${n} · ${name}`;
  return label.length > 44 ? `${label.slice(0, 43)}…` : label;
}

export const isPicture = (file: File): boolean =>
  (file.type.startsWith('image/') && file.type !== 'image/svg+xml') || isHeic(file.name, file.type);

/**
 * What goes with the question when several files arrive at once: one picture or one file as it is; two or more
 * pictures on one numbered sheet (up to PER_SHEET). ``left`` = what could not go along, for one calm note.
 */
export async function combineForQuestion(
  files: File[],
  draw: (pictures: File[]) => Promise<File> = drawSheet,
): Promise<{ file: File | null; pictures: number; left: File[] }> {
  if (files.length === 0) return { file: null, pictures: 0, left: [] };
  const pictures = files.filter(isPicture);
  if (pictures.length < 2) return { file: files[0], pictures: isPicture(files[0]) ? 1 : 0, left: files.slice(1) };
  const taken = pictures.slice(0, PER_SHEET);
  try {
    const sheet = await draw(taken);
    return { file: sheet, pictures: taken.length, left: files.filter((f) => !taken.includes(f)) };
  } catch {
    // A picture the browser cannot draw: the first one goes alone, as before.
    return { file: pictures[0], pictures: 1, left: files.filter((f) => f !== pictures[0]) };
  }
}

/** One sheet: white page, each picture under its number and name; a JPEG named after its pictures. */
export async function drawSheet(pictures: File[]): Promise<File> {
  const layout = sheetLayout(pictures.length);
  const canvas = document.createElement('canvas');
  canvas.width = layout.width;
  canvas.height = layout.height;
  const pen = canvas.getContext('2d');
  if (!pen) throw new Error('no canvas');
  pen.fillStyle = '#ffffff';
  pen.fillRect(0, 0, layout.width, layout.height);
  pen.font = '600 22px system-ui, sans-serif';
  pen.textBaseline = 'middle';
  for (const [i, picture] of pictures.entries()) {
    const cell = layout.cells[i];
    const bitmap = await createImageBitmap(picture);
    const place = fitInCell(bitmap.width, bitmap.height, cell);
    pen.drawImage(bitmap, place.x, place.y, place.width, place.height);
    bitmap.close();
    pen.fillStyle = '#111111';
    pen.fillText(tileLabel(i + 1, picture.name), cell.x + 4, cell.y + LABEL / 2, CELL - 8);
  }
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
  if (!blob) throw new Error('no sheet');
  return new File([blob], `Pictures 1–${pictures.length}.jpg`, { type: 'image/jpeg' });
}

/** An iPhone photo (HEIC) the browser can't decode (only Safari can): the note names it and says how to send it. */
export class PictureNotReadable extends Error {
  constructor(readonly fileName: string) {
    super(fileName);
  }
}

async function redraw(blob: Blob, name: string, type: 'image/jpeg' | 'image/png'): Promise<File> {
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'from-image' });
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
  bitmap.close();
  const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.9));
  if (!out) throw new Error('no picture');
  return new File([out], name, { type });
}

/**
 * Only the picture goes: where and how it was taken (GPS, camera, owner) is taken out of its bytes, without
 * re-encoding. A photo turned by EXIF is drawn upright instead (it would show sideways without its EXIF); an iPhone
 * photo is drawn as a JPEG where the browser can, else PictureNotReadable. Other files come back as they are.
 */
export async function cleanPicture(file: File): Promise<File> {
  if (isHeic(file.name, file.type)) {
    try {
      return await redraw(file, file.name.replace(/\.(heic|heif)$/i, '.jpg'), 'image/jpeg');
    } catch {
      throw new PictureNotReadable(file.name);
    }
  }
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) return file;
  const clean = stripPictureMetadata(new Uint8Array(await file.arrayBuffer()), file.type);
  if (clean.orientation > 1) {
    try {
      return await redraw(file, file.name, file.type === 'image/png' ? 'image/png' : 'image/jpeg');
    } catch {
      // Not drawable here: send it cleaned, even if it shows turned.
    }
  }
  if (!clean.removed) return file;
  return new File([clean.bytes as Uint8Array<ArrayBuffer>], file.name, { type: file.type, lastModified: file.lastModified });
}

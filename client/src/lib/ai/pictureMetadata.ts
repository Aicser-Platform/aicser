// Same as the desktop app's packages/shared/src/ai/pictureMetadata.ts (copied, not imported: the repos don't share files yet).
// What a picture says about where and how it was taken (GPS position, camera, owner, editing history) is taken out
// before it goes to an AI or a server: only the picture goes. Done on the file's bytes, so the picture itself is
// untouched (no re-encoding, no loss). A photo that needs turning (EXIF orientation other than 1) says so; the caller
// redraws it upright, since without its EXIF block it would show sideways.

export interface CleanPicture {
  bytes: Uint8Array;
  /** EXIF orientation found (1 = upright, 6 = turned a quarter clockwise…); 1 when there was none. */
  orientation: number;
  /** Something was taken out. */
  removed: boolean;
}

/** Picture bytes without their metadata, for JPEG, PNG and WebP; other kinds come back as they are. */
export function stripPictureMetadata(bytes: Uint8Array, mimeType: string): CleanPicture {
  try {
    if (mimeType === 'image/jpeg') return stripJpeg(bytes);
    if (mimeType === 'image/png') return stripPng(bytes);
    if (mimeType === 'image/webp') return stripWebp(bytes);
  } catch {
    // A file that does not follow its format: leave it to the decoder, which will say if it can't be read.
  }
  return { bytes, orientation: 1, removed: false };
}

const ascii = (bytes: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...bytes.subarray(at, at + length));

// JPEG: drop APP1 (EXIF, XMP), APP2 except its ICC colour profile, APP12–APP15 and comments; keep everything else.
function stripJpeg(bytes: Uint8Array): CleanPicture {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return { bytes, orientation: 1, removed: false };
  const kept: Uint8Array[] = [bytes.subarray(0, 2)];
  let orientation = 1;
  let removed = false;
  let at = 2;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) throw new Error('not a marker');
    const marker = bytes[at + 1];
    if (marker === 0xda) break; // start of the picture data: the rest is kept as it is
    const length = (bytes[at + 2] << 8) | bytes[at + 3];
    const end = at + 2 + length;
    if (length < 2 || end > bytes.length) throw new Error('bad segment');
    const body = bytes.subarray(at + 4, end);
    const isExif = marker === 0xe1 && ascii(body, 0, 6) === 'Exif\0\0';
    if (isExif) orientation = exifOrientation(body.subarray(6));
    const isIcc = marker === 0xe2 && ascii(body, 0, 12) === 'ICC_PROFILE\0';
    const drop =
      marker === 0xe1 || (marker === 0xe2 && !isIcc) || (marker >= 0xec && marker <= 0xef) || marker === 0xfe;
    if (drop) removed = true;
    else kept.push(bytes.subarray(at, end));
    at = end;
  }
  kept.push(bytes.subarray(at));
  return { bytes: removed ? join(kept) : bytes, orientation, removed };
}

/** The Orientation tag (0x0112) of an EXIF (TIFF) block; 1 when there is none. */
export function exifOrientation(tiff: Uint8Array): number {
  if (tiff.length < 8) return 1;
  const little = tiff[0] === 0x49 && tiff[1] === 0x49;
  const u16 = (at: number) => (little ? tiff[at] | (tiff[at + 1] << 8) : (tiff[at] << 8) | tiff[at + 1]);
  const u32 = (at: number) =>
    little
      ? (tiff[at] | (tiff[at + 1] << 8) | (tiff[at + 2] << 16) | (tiff[at + 3] << 24)) >>> 0
      : ((tiff[at] << 24) | (tiff[at + 1] << 16) | (tiff[at + 2] << 8) | tiff[at + 3]) >>> 0;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return 1;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) break;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

// PNG: drop text chunks (tEXt, zTXt, iTXt), eXIf and the time stamp; keep the picture, colour and transparency.
const PNG_DROP = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
function stripPng(bytes: Uint8Array): CleanPicture {
  if (ascii(bytes, 1, 3) !== 'PNG') return { bytes, orientation: 1, removed: false };
  const kept: Uint8Array[] = [bytes.subarray(0, 8)];
  let orientation = 1;
  let removed = false;
  let at = 8;
  while (at + 12 <= bytes.length) {
    const length = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
    const type = ascii(bytes, at + 4, 4);
    const end = at + 12 + length;
    if (end > bytes.length) throw new Error('bad chunk');
    if (type === 'eXIf') orientation = exifOrientation(bytes.subarray(at + 8, at + 8 + length));
    if (PNG_DROP.has(type)) removed = true;
    else kept.push(bytes.subarray(at, end));
    at = end;
    if (type === 'IEND') break;
  }
  return { bytes: removed ? join(kept) : bytes, orientation, removed };
}

// WebP: drop the EXIF and XMP chunks and clear their flags in VP8X; the RIFF size is written again.
function stripWebp(bytes: Uint8Array): CleanPicture {
  if (ascii(bytes, 0, 4) !== 'RIFF' || ascii(bytes, 8, 4) !== 'WEBP') return { bytes, orientation: 1, removed: false };
  const kept: Uint8Array[] = [];
  let orientation = 1;
  let removed = false;
  let at = 12;
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at, 4);
    const size = (bytes[at + 4] | (bytes[at + 5] << 8) | (bytes[at + 6] << 16) | (bytes[at + 7] << 24)) >>> 0;
    const end = at + 8 + size + (size % 2);
    if (at + 8 + size > bytes.length) throw new Error('bad chunk');
    if (type === 'EXIF') {
      const body = bytes.subarray(at + 8, at + 8 + size);
      orientation = exifOrientation(ascii(body, 0, 6) === 'Exif\0\0' ? body.subarray(6) : body);
    }
    if (type === 'EXIF' || type === 'XMP ') removed = true;
    else if (type === 'VP8X') {
      const chunk = bytes.slice(at, Math.min(end, bytes.length));
      chunk[8] &= ~(0x08 | 0x04); // the EXIF and XMP flags
      kept.push(chunk);
    } else kept.push(bytes.subarray(at, Math.min(end, bytes.length)));
    at = end;
  }
  if (!removed) return { bytes, orientation, removed };
  const body = join(kept);
  const out = new Uint8Array(12 + body.length);
  out.set(bytes.subarray(0, 12));
  const riff = 4 + body.length;
  out[4] = riff & 0xff;
  out[5] = (riff >> 8) & 0xff;
  out[6] = (riff >> 16) & 0xff;
  out[7] = (riff >>> 24) & 0xff;
  out.set(body, 12);
  return { bytes: out, orientation, removed };
}

function join(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

/** HEIC/HEIF (iPhone photos): named by type or, when the system gives none, by the file's extension. */
export function isHeic(name: string, mimeType: string): boolean {
  return /^image\/hei[cf](-sequence)?$/.test(mimeType) || /\.(heic|heif)$/i.test(name);
}

import { describe, expect, it } from 'vitest';
import { exifOrientation, isHeic, stripPictureMetadata } from './pictureMetadata';

const bytes = (...parts: Array<number[] | string>) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));
const segment = (marker: number, body: Uint8Array) =>
  bytes([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff], [...body]);

/** A big-endian TIFF block with one tag: Orientation = ``value``. */
const tiff = (value: number) =>
  bytes('MM', [0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);

describe('JPEG', () => {
  const jfif = segment(0xe0, bytes('JFIF\0', [1, 1, 0, 0, 1, 0, 1, 0, 0]));
  const exif = segment(0xe1, bytes('Exif\0\0', [...tiff(6)], 'GPS 11.55N 104.92E'));
  const icc = segment(0xe2, bytes('ICC_PROFILE\0', [1, 1], 'colour'));
  const comment = segment(0xfe, bytes('taken by Sam'));
  const scan = bytes([0xff, 0xda, 0, 2], [1, 2, 3, 0xff, 0xd9]);
  const photo = bytes([0xff, 0xd8], [...jfif], [...exif], [...icc], [...comment], [...scan]);

  it('takes out EXIF and comments, keeps the colour profile and the picture, and reads the orientation', () => {
    const out = stripPictureMetadata(photo, 'image/jpeg');
    expect(out).toMatchObject({ orientation: 6, removed: true });
    expect(out.bytes).toEqual(bytes([0xff, 0xd8], [...jfif], [...icc], [...scan]));
    expect(new TextDecoder().decode(out.bytes)).not.toContain('GPS');
  });

  it('gives a clean file back unchanged', () => {
    const clean = bytes([0xff, 0xd8], [...jfif], [...scan]);
    const out = stripPictureMetadata(clean, 'image/jpeg');
    expect(out).toMatchObject({ orientation: 1, removed: false });
    expect(out.bytes).toBe(clean);
  });

  it('leaves a broken file to the decoder', () => {
    const broken = bytes([0xff, 0xd8, 0x00, 0x11]);
    expect(stripPictureMetadata(broken, 'image/jpeg').bytes).toBe(broken);
  });
});

describe('PNG', () => {
  const chunk = (type: string, body: Uint8Array) =>
    bytes([0, 0, (body.length >> 8) & 0xff, body.length & 0xff], type, [...body], [9, 9, 9, 9]);
  const head = bytes([0x89], 'PNG', [13, 10, 26, 10]);
  const ihdr = chunk('IHDR', new Uint8Array(13));
  const idat = chunk('IDAT', bytes([1, 2, 3]));
  const iend = chunk('IEND', new Uint8Array(0));

  it('takes out text, EXIF and time chunks', () => {
    const png = bytes(
      [...head],
      [...ihdr],
      [...chunk('tEXt', bytes('Author\0Sam'))],
      [...chunk('eXIf', tiff(8))],
      [...idat],
      [...iend]
    );
    const out = stripPictureMetadata(png, 'image/png');
    expect(out).toMatchObject({ orientation: 8, removed: true });
    expect(out.bytes).toEqual(bytes([...head], [...ihdr], [...idat], [...iend]));
  });
});

describe('WebP', () => {
  const chunk = (type: string, body: Uint8Array) =>
    bytes(type, [body.length & 0xff, body.length >> 8, 0, 0], [...body], body.length % 2 ? [0] : []);

  it('takes out EXIF and XMP, clears their flags and writes the size again', () => {
    const vp8x = chunk('VP8X', bytes([0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const image = chunk('VP8L', bytes([1, 2, 3, 4]));
    const body = bytes('WEBP', [...vp8x], [...image], [...chunk('EXIF', tiff(3))], [...chunk('XMP ', bytes('<x/>'))]);
    const file = bytes('RIFF', [body.length & 0xff, body.length >> 8, 0, 0], [...body]);
    const out = stripPictureMetadata(file, 'image/webp');
    expect(out).toMatchObject({ orientation: 3, removed: true });
    const cleanVp8x = chunk('VP8X', bytes([0, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
    const size = 4 + cleanVp8x.length + image.length;
    expect(out.bytes).toEqual(bytes('RIFF', [size, 0, 0, 0], 'WEBP', [...cleanVp8x], [...image]));
  });
});

it('reads orientation from little-endian EXIF too, and ignores nonsense', () => {
  const little = bytes('II', [42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]);
  expect(exifOrientation(little)).toBe(6);
  expect(exifOrientation(bytes('MM', [0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 99]))).toBe(1);
  expect(exifOrientation(new Uint8Array(3))).toBe(1);
});

it('knows iPhone photos by type or name', () => {
  expect(isHeic('IMG_0001.HEIC', '')).toBe(true);
  expect(isHeic('x', 'image/heif')).toBe(true);
  expect(isHeic('x.jpg', 'image/jpeg')).toBe(false);
});

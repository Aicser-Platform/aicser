/** Reads barcodes from a camera picture or a photo, the same way in every browser (iPhones have no reader of their own). */
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader';

let ready: Promise<unknown> | null = null;

/** Loads the reader, which Aicser serves itself (scripts/copy-vision.mjs). */
export function loadReader(): Promise<unknown> {
  ready ??= prepareZXingModule({
    overrides: { locateFile: (path: string) => (path.endsWith('.wasm') ? '/barcode/zxing_reader.wasm' : path) },
    fireImmediately: true,
  }).catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export async function readCode(picture: ImageData | Blob): Promise<string | null> {
  await loadReader();
  const found = await readBarcodes(picture, {
    formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128', 'Code39', 'ITF', 'QRCode'],
    maxNumberOfSymbols: 1,
    tryHarder: true,
  });
  return found.find((f) => f.isValid && f.text.trim())?.text.trim() ?? null;
}

/**
 * WebAssembly files served by Aicser itself. The barcode reader (zxing-wasm, MIT) reads barcodes in every browser:
 * iPhones and Firefox have no reader of their own.
 *
 * The person segmenter behind the recorder's camera backgrounds (MediaPipe, Apache-2.0) is served by Aicser itself, so
 * nothing is fetched from elsewhere. Version 0.10.21 on purpose: later ones send usage logs to Google.
 */
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const from = join(root, 'node_modules/@mediapipe/tasks-vision/wasm');
const to = join(root, 'public/vision');
if (existsSync(from)) {
  mkdirSync(to, { recursive: true });
  for (const file of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) copyFileSync(join(from, file), join(to, file));
}

const reader = join(root, 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm');
if (existsSync(reader)) {
  mkdirSync(join(root, 'public/barcode'), { recursive: true });
  copyFileSync(reader, join(root, 'public/barcode/zxing_reader.wasm'));
}

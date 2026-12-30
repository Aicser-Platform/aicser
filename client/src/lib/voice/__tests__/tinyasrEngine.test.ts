import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error a plain module the worker loads from public/, without types
import { createEngine, piecesText } from '../../../../public/voice/tinyasr-engine.mjs';

const wasm = path.join(__dirname, '../../../../public/voice/tinyasr.wasm');

describe('TinyASR engine', () => {
  it('joins the words as written: a space between them, none before a joined syllable', () => {
    expect(piecesText([[{ text: 'Sales' }, { text: 'by' }], [{ text: 'month.' }]])).toBe('Sales by month.');
    expect(piecesText([[{ text: 'សួស' }, { text: 'ស្តី', join: true }, { text: 'Aicser' }]])).toBe('សួសស្តី Aicser');
  });

  it('loads the WebAssembly the page ships and refuses a model that is not one', async () => {
    const engine = await createEngine(fs.readFileSync(wasm));
    expect(() => engine.load(new Uint8Array([1, 2, 3]), new Uint8Array([4]))).toThrow();
    expect(() => engine.transcribe(new Float32Array(16))).toThrow('Voice is not ready.');
  });

  // By hand, with unpacked model files: TINYASR_MODELS=<dir with en-km.tzf, silero_vad.onnx, tinylid.bin>
  // TINYASR_PCM=<16 kHz mono f32 little-endian file> npx vitest run src/lib/voice/__tests__/tinyasrEngine.test.ts
  it.skipIf(!process.env.TINYASR_MODELS)('writes down a real Khmer recording', async () => {
    const dir = process.env.TINYASR_MODELS as string;
    const engine = await createEngine(fs.readFileSync(wasm));
    const read = (f: string) => new Uint8Array(fs.readFileSync(path.join(dir, f)));
    expect(engine.load(read('en-km.tzf'), read('silero_vad.onnx'), read('tinylid.bin'))).toEqual(['en', 'km']);
    const raw = fs.readFileSync(process.env.TINYASR_PCM as string);
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
    const { text, lang } = engine.transcribe(pcm, 'km-KH', ['Aicser']);
    expect(lang).toBe('km');
    expect(text.length).toBeGreaterThan(20);
  }, 60_000);
});

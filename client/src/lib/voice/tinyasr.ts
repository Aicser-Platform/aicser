/**
 * The browser's own voice to text: TinyASR in WebAssembly, in a worker (public/voice/tinyasr-worker.mjs), so no audio
 * leaves the browser and it works for visitors who aren't signed in. A language pack (about 36 MB for English and
 * Khmer) is downloaded the first time, checked against its SHA-256 and kept in the browser's cache.
 */
import { filesFor, packFor } from './tinyasrPacks';

type Reply =
  | { id: number; type: 'progress'; done: number; total: number }
  | { id: number; type: 'ready' }
  | { id: number; type: 'text'; text: string; lang: string }
  | { id: number; type: 'error'; reason: string };

/** Everything the worker needs: WebAssembly, module workers, the browser's gzip, its cache and SHA-256. */
export function browserVoiceSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof WebAssembly === 'object' &&
    typeof Worker === 'function' &&
    typeof DecompressionStream === 'function' &&
    typeof caches === 'object' &&
    Boolean(globalThis.crypto?.subtle) &&
    typeof AudioWorkletNode === 'function'
  );
}

let worker: Worker | null = null;
let nextId = 1;
const waiting = new Map<number, { resolve: (r: Reply) => void; onProgress?: (done: number, total: number) => void }>();

function theWorker(): Worker {
  if (worker) return worker;
  worker = new Worker('/voice/tinyasr-worker.mjs', { type: 'module' });
  worker.onmessage = (event: MessageEvent<Reply>) => {
    const reply = event.data;
    const asked = waiting.get(reply.id);
    if (!asked) return;
    if (reply.type === 'progress') {
      asked.onProgress?.(reply.done, reply.total);
      return;
    }
    waiting.delete(reply.id);
    asked.resolve(reply);
  };
  worker.onerror = () => {
    for (const [id, asked] of waiting) asked.resolve({ id, type: 'error', reason: 'worker' });
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

function ask(message: Record<string, unknown>, onProgress?: (done: number, total: number) => void, transfer: Transferable[] = []) {
  const id = nextId++;
  return new Promise<Reply>((resolve) => {
    waiting.set(id, { resolve, onProgress });
    theWorker().postMessage({ id, ...message }, transfer);
  });
}

/** Whether there's a pack for this speech language (`km-KH`). */
export function hasBrowserVoice(lang: string): boolean {
  return browserVoiceSupported() && packFor(lang) !== null;
}

/** Loads the pack for `lang` (downloading it the first time, with progress). */
export async function prepareBrowserVoice(lang: string, onProgress?: (done: number, total: number) => void): Promise<void> {
  const pack = packFor(lang);
  if (!pack) throw new Error('no-pack');
  const reply = await ask({ type: 'prepare', pack, files: filesFor(pack) }, onProgress);
  if (reply.type === 'error') throw new Error(reply.reason);
}

/** The words in 16 kHz mono `samples`, with the words on screen as hints. */
export async function transcribeInBrowser(samples: Float32Array, lang: string, words: string[]): Promise<string> {
  const pack = packFor(lang);
  if (!pack) throw new Error('no-pack');
  const pcm = samples.slice();
  const reply = await ask({ type: 'transcribe', pack, files: filesFor(pack), pcm, lang, words }, undefined, [pcm.buffer]);
  if (reply.type === 'error') throw new Error(reply.reason);
  return reply.type === 'text' ? reply.text : '';
}

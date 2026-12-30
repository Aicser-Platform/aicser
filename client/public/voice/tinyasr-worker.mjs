// The browser's own voice to text (src/lib/voice/tinyasr.ts starts this as a module worker): TinyASR in WebAssembly, so
// no audio leaves the browser. Model files come gzipped from one pinned upstream commit; each is checked against the
// SHA-256 the page sends before it is used, unpacked by the browser and kept in its cache for next time.
import { createEngine } from './tinyasr-engine.mjs';

const CACHE = 'aicser-voice-v1';
let engine = null;
let loadedPack = null;

function relaxedSimd() {
  // A module with one relaxed-SIMD instruction validates only where the browser has it.
  const probe = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 15, 1, 13, 0, 65, 1,
    253, 15, 65, 2, 253, 15, 253, 128, 2, 11]);
  try {
    return WebAssembly.validate(probe);
  } catch {
    return false;
  }
}

async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A model file's unpacked bytes: from the cache, else downloaded, checked and unpacked (with progress). */
async function file({ url, sha256: expected, size }, onBytes) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(url);
  if (hit) return new Uint8Array(await hit.arrayBuffer());
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error('download');
  const reader = response.body.getReader();
  const parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onBytes(got);
  }
  const gz = new Uint8Array(got);
  let at = 0;
  for (const p of parts) {
    gz.set(p, at);
    at += p.length;
  }
  if (got !== size || (await sha256(gz)) !== expected) throw new Error('checksum');
  const plain = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  await cache.put(url, new Response(plain));
  return plain;
}

async function prepare({ pack, files }, post) {
  if (engine && loadedPack === pack) return;
  const wasm = await (await fetch(relaxedSimd() ? '/voice/tinyasr-relaxed.wasm' : '/voice/tinyasr.wasm')).arrayBuffer();
  engine ??= await createEngine(wasm);
  const total = files.reduce((sum, f) => sum + f.size, 0);
  const done = files.map(() => 0);
  const bytes = [];
  for (const [i, f] of files.entries()) {
    bytes.push(
      await file(f, (n) => {
        done[i] = n;
        post({ type: 'progress', done: done.reduce((a, b) => a + b, 0), total });
      })
    );
    done[i] = f.size;
  }
  const [asr, vad, lid] = bytes;
  engine.load(asr, vad, lid);
  loadedPack = pack;
}

self.onmessage = async (event) => {
  const { id, type } = event.data;
  const post = (message) => self.postMessage({ id, ...message });
  try {
    if (type === 'prepare') {
      await prepare(event.data, post);
      post({ type: 'ready' });
    } else if (type === 'transcribe') {
      await prepare(event.data, post);
      const { text, lang } = engine.transcribe(event.data.pcm, event.data.lang, event.data.words);
      post({ type: 'text', text, lang });
    }
  } catch (error) {
    post({ type: 'error', reason: error instanceof Error ? error.message : String(error) });
  }
};

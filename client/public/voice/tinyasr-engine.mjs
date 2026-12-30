// Speech to text in the browser: Telegram's TinyASR (Apache-2.0) built for WebAssembly (tinyasr.wasm, see README.md),
// driven through its C API. No network here: the worker hands in the model bytes. Runs in a worker and in Node (tests).

const enc = new TextEncoder();
const dec = new TextDecoder();
/** TinyASR's own default bias toward the words given as context. */
const CONTEXT_SCORE = 1.3;
/** Beam of the full-context pass (TinyASR's default). */
const BEAM = 4;

/** The words of one decoded piece (JSON from tinyasr_file_next) as text: a space before each, except a joined one. */
export function piecesText(pieces) {
  let text = '';
  for (const words of pieces) {
    for (const w of words) {
      if (!w.join && text && w.text) text += ' ';
      text += w.text;
    }
  }
  return text.trim();
}

export async function createEngine(wasmBytes) {
  const { instance } = await WebAssembly.instantiate(wasmBytes, { env: { now: () => performance.now() / 1000 } });
  const x = instance.exports;
  const mem = () => new Uint8Array(x.memory.buffer);
  const alloc = (bytes) => {
    const p = x.tinyasr_alloc(bytes.length);
    mem().set(bytes, p);
    return { p, n: bytes.length, free: () => x.tinyasr_dealloc(p, bytes.length) };
  };
  const cstr = (s) => alloc(enc.encode(`${s}\0`));
  const read = (p) => {
    if (!p) return null;
    const m = mem();
    let end = p;
    while (m[end]) end += 1;
    return dec.decode(m.subarray(p, end));
  };
  const withErr = (call) => {
    const err = x.tinyasr_alloc(512);
    mem()[err] = 0;
    try {
      const out = call(err, 512);
      return { out, err: read(err) };
    } finally {
      x.tinyasr_dealloc(err, 512);
    }
  };

  let models = 0;
  let lid = 0;
  let langs = [];

  return {
    /** Loads a pack (asr: .tzf bytes) with the voice detector (vad) and, for several languages, the language detector. */
    load(asr, vad, lidBytes) {
      this.unload();
      const a = alloc(asr);
      const v = alloc(vad);
      try {
        const { out, err } = withErr((e, n) => x.tinyasr_load(a.p, a.n, v.p, v.n, e, n));
        if (!out) throw new Error(err || 'The voice model could not be read.');
        models = out;
      } finally {
        a.free();
        v.free();
      }
      langs = Array.from({ length: x.tinyasr_lang_count(models) }, (_, i) => read(x.tinyasr_lang(models, i)));
      if (lidBytes && langs.length > 1) {
        const l = alloc(lidBytes);
        const v2 = alloc(vad);
        try {
          lid = x.tinylid_load(l.p, l.n);
          if (lid) x.tinylid_set_vad(lid, v2.p, v2.n);
        } finally {
          l.free();
          v2.free();
        }
      }
      return langs;
    },
    unload() {
      if (models) x.tinyasr_free(models);
      if (lid) x.tinylid_free(lid);
      models = 0;
      lid = 0;
      langs = [];
    },
    /** The words in 16 kHz mono samples: in `lang` when the pack has it, else the pack language the detector hears. */
    transcribe(pcm, lang = '', words = []) {
      if (!models) throw new Error('Voice is not ready.');
      const audio = alloc(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
      try {
        const base = (lang.split(/[-_]/)[0] || '').toLowerCase();
        let spoken = langs.includes(base) ? base : langs[0];
        if (lid) {
          const candidates = cstr(langs.join(','));
          const out = x.tinyasr_alloc(32);
          try {
            if (x.tinylid_detect(lid, audio.p, pcm.length, candidates.p, out, 32, 0) === 1) spoken = read(out) || spoken;
          } finally {
            candidates.free();
            x.tinyasr_dealloc(out, 32);
          }
        }
        const code = cstr(spoken);
        const { out: file, err } = withErr((e, n) => x.tinyasr_file_new(models, code.p, BEAM, e, n));
        code.free();
        if (!file) throw new Error(err || 'Voice can not write down this language.');
        try {
          const hints = words.map((w) => String(w).trim()).filter(Boolean).slice(0, 200).join(', ');
          if (hints) {
            const d = cstr(hints);
            x.tinyasr_file_set_context(file, 0, d.p, 0, CONTEXT_SCORE);
            d.free();
          }
          x.tinyasr_file_push(file, audio.p, pcm.length);
          x.tinyasr_file_finish(file);
          const pieces = [];
          for (let p = x.tinyasr_file_next(file); p; p = x.tinyasr_file_next(file)) pieces.push(JSON.parse(read(p)));
          return { text: piecesText(pieces), lang: spoken };
        } finally {
          x.tinyasr_file_free(file);
        }
      } finally {
        audio.free();
      }
    },
  };
}

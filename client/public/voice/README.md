# Voice to text in the browser (TinyASR)

Telegram's TinyASR, Apache License 2.0 (`TINYASR-LICENSE.txt`): https://github.com/dkaraush/tinyasr

- `tinyasr.wasm`, `tinyasr-relaxed.wasm`: its browser build (`web/wasm`, one thread), built from upstream commit
  `c2e03f26442ab2e4b9e14c3919a85eede2f86d84` (the first under Apache 2.0) with Rust 1.95, unchanged:
  - `tinyasr.wasm` (SIMD128) sha256 `19ae17cd51c0748a7d00cdb2eaac53c0a446c94965a29039bf9e9e540cd77446`
  - `tinyasr-relaxed.wasm` (SIMD128 + relaxed SIMD, used where the browser has it) sha256 `dd910dffb1a33d0c0bde824423f906825b49fe98cf4d0d9a7a3f3cb10c0f4ce8`
- `tinyasr-engine.mjs`: drives its C API (loading a pack, picking the language, writing down a phrase).
- `tinyasr-worker.mjs`: downloads a language pack from the same commit, checks each file against the SHA-256 in
  `src/lib/voice/tinyasrPacks.ts`, unpacks it and keeps it in the browser's cache.

To rebuild (paths are remapped so none of this machine's end up in the files):

```sh
git clone https://github.com/dkaraush/tinyasr && cd tinyasr && git checkout c2e03f26442ab2e4b9e14c3919a85eede2f86d84
cd web/wasm
R="--remap-path-prefix=$(cd ../.. && pwd)=/tinyasr --remap-path-prefix=$HOME/.cargo=/cargo --remap-path-prefix=$HOME/.rustup=/rustup"
RUSTFLAGS="-C target-feature=+simd128 $R" cargo build --release --target wasm32-unknown-unknown
RUSTFLAGS="-C target-feature=+simd128,+relaxed-simd $R" cargo build --release --target wasm32-unknown-unknown --target-dir target/relaxed
```

To move to a newer commit: rebuild both files from it, and regenerate `src/lib/voice/tinyasrPacks.ts` from its
`models/` folder (sizes and SHA-256 of every `.gz`).

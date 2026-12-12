# Khmer speech recognition (aicser-llm-kh)

| File | Source | Revision | Licence |
|------|--------|----------|---------|
| `krama_asr.py` | https://huggingface.co/Nukthean/krama-asr-khmer (Krama Khmer ASR by Nukthean) | `1813eb4dbf20fb5f800aa99a1ea9523dd592b13a` | Apache-2.0; built on `google/embeddinggemma-2` (Apache-2.0) |
| `asr_lm.py` | DataTicon (kh-tts) | — | Apache-2.0 |

Vendored, not loaded from the Hub at run time: the model ships its own inference code, and loading it live would run
whatever the upstream repository holds that day. This copy was reviewed (standard ML imports only, no exec/eval,
subprocess or network beyond downloading its own weights) and the weights are pinned to the same revision
(`backend.py`). Local change (DataTicon, 2026-12-04): `transcribe()` takes an optional cluster language model for
beam candidates. To update: diff the new upstream file, review, bump the revision here and in `backend.py` together.

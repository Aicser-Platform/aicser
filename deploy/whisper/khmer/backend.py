"""Khmer speech to text with Krama Khmer ASR (aicser-llm-kh): the best Khmer recogniser we measured (macro CER 6.9%
over FLEURS, synthetic voices, telephone and code-switch, beam decoding, 2026-12-02; Whisper large-v3-turbo ~90%).

Weights: the pinned base checkpoint below unless KH_ASR_KH_WEIGHTS names our own (a local folder or an HF repo in the
same format, possibly private: HF_TOKEN). With weights that ship a Khmer cluster language model (lm/) and the kenlm
module installed, beam candidates use it too. KH_ASR_BEAM sets the beam (default 5; lower is faster on a busy CPU).
"""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any, Dict, Optional

import numpy as np

REPO = "Nukthean/krama-asr-khmer"
REVISION = "1813eb4dbf20fb5f800aa99a1ea9523dd592b13a"  # the reviewed revision (khmer/README.md)

_state: Dict[str, Any] = {}
_lock = threading.Lock()


def _load() -> Dict[str, Any]:
    with _lock:
        if _state:
            return _state
        from huggingface_hub import snapshot_download

        from khmer import krama_asr

        weights = os.getenv("KH_ASR_KH_WEIGHTS", "").strip()
        files = ["config.json", "vocab.json", "model.safetensors", "lm/*"]
        if weights and Path(weights).is_dir():
            local = weights
        elif weights:
            local = snapshot_download(repo_id=weights, token=os.getenv("HF_TOKEN") or None, allow_patterns=files)
        else:
            local = snapshot_download(repo_id=REPO, revision=REVISION, allow_patterns=files[:3])
        model, tokens = krama_asr.load_model(local, device=os.getenv("KH_ASR_DEVICE", "cpu"))
        lm, cfg = None, {}
        try:
            from khmer.asr_lm import load_lm_dir

            lm, cfg = load_lm_dir(local)
        except Exception:  # noqa: BLE001 - plain beam search without it
            lm, cfg = None, {}
        _state.update(mod=krama_asr, model=model, tokens=tokens, lm=lm, cfg=cfg,
                      beam=int(os.getenv("KH_ASR_BEAM", "") or cfg.get("beam_size") or 5))
        return _state


def warm() -> None:
    _load()


def transcribe(path: str) -> str:
    """The words in an audio file of any format faster-whisper can read (decoded to 16 kHz mono)."""
    from faster_whisper.audio import decode_audio

    s = _load()
    audio = np.asarray(decode_audio(path, sampling_rate=16000), dtype=np.float32)
    if audio.size == 0:
        return ""
    kw: Dict[str, Any] = {}
    if s["lm"] is not None:
        kw = {"cluster_lm": s["lm"], "lm_alpha": s["cfg"]["alpha"], "lm_beta": s["cfg"]["beta"],
              "ctc_weight": s["cfg"]["ctc_weight"], "dec_weight": s["cfg"]["dec_weight"]}
    out = s["mod"].transcribe(s["model"], s["tokens"], audio, sr=16000, use_decoder=True, beam_size=s["beam"], **kw)
    return (out if isinstance(out, str) else str(out)).strip()


def name() -> Optional[str]:
    return "aicser-llm-kh"

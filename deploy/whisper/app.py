"""AicserAI speech: speech to text (Whisper, with a Khmer model) and text to speech (VoxCPM2), on this install.

OpenAI-compatible routes, so the app server talks to it like any speech API, and audio never leaves the install:

- POST /v1/audio/transcriptions   faster-whisper (MIT). WHISPER_MODEL for the final text, a faster
  WHISPER_PREVIEW_MODEL (model="preview") for live words while someone is still speaking. With KHMER_MODEL set (a
  Whisper fine-tune in CTranslate2 format, e.g. Tha-ASR converted at build time), Khmer speech — asked for with
  language=km, or detected — is transcribed with it: generic Whisper is weak at Khmer.
- POST /v1/audio/speech           VoxCPM2 (Apache-2.0, speaks Khmer and 30+ languages) when the image was built with
  WITH_TTS=1; otherwise it answers 503 "text to speech is off". WAV out.

Whisper reads 30-second windows, so a pass costs about the same for any short clip: ~1.8 s with base, ~5.5 s with
small on a laptop CPU. VoxCPM2 is a 2B model: real time on a GPU, slow on a CPU (fewer steps there: TTS_STEPS).
"""

from __future__ import annotations

import hmac
import io
import os
import tempfile
import threading
import wave
from typing import Any, Dict, Optional

from fastapi import Body, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response

MODEL = os.getenv("WHISPER_MODEL", "small")
PREVIEW_MODEL = os.getenv("WHISPER_PREVIEW_MODEL", "base")
KHMER_MODEL = os.getenv("KHMER_MODEL", "").strip()
DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
# Khmer fine-tunes lose accuracy at int8 (Tha-ASR's card): full precision by default.
KHMER_COMPUTE_TYPE = os.getenv("KHMER_COMPUTE_TYPE", "float32")
API_KEY = os.getenv("WHISPER_API_KEY", "")
MAX_BYTES = int(os.getenv("WHISPER_MAX_BYTES", str(25 * 1024 * 1024)))

TTS_MODEL = os.getenv("TTS_MODEL", "openbmb/VoxCPM2")
TTS_DEVICE = os.getenv("TTS_DEVICE", "cpu")
TTS_STEPS = int(os.getenv("TTS_STEPS", "6" if TTS_DEVICE == "cpu" else "10"))
TTS_CFG = float(os.getenv("TTS_CFG", "2.0"))
MAX_TTS_CHARS = int(os.getenv("TTS_MAX_CHARS", "2000"))

app = FastAPI(title="AicserAI speech", docs_url=None, redoc_url=None)
_models: Dict[str, Any] = {}
_lock = threading.Lock()
_tts: Dict[str, Any] = {}
_tts_lock = threading.Lock()


def _check_key(authorization: str) -> None:
    if API_KEY and not hmac.compare_digest(authorization, f"Bearer {API_KEY}"):
        raise HTTPException(status_code=401, detail="Unauthorized")


# ── Speech to text ─────────────────────────────────────────────────────────────────────────────────────

def _get_model(name: str = MODEL, compute_type: str = COMPUTE_TYPE):
    """Loaded on first use (downloaded once into the model cache volume)."""
    loaded = _models.get(name)
    if loaded is not None:  # no wait while the other model is still downloading
        return loaded
    with _lock:
        if name not in _models:
            from faster_whisper import WhisperModel

            _models[name] = WhisperModel(name, device=DEVICE, compute_type=compute_type)
        return _models[name]


def _language(requested: str) -> Optional[str]:
    """"km-KH" → "km"; "" → None (detect)."""
    return (requested.split("-")[0].strip().lower() or None) if requested else None


# Generic Whisper often mistakes Khmer for another language (Chinese, Lao, Thai…), so with a Khmer model the Khmer
# model hears everything unless another language is detected this confidently. Khmer fine-tunes like Tha-ASR also
# transcribe English and mixed Khmer–English speech.
OTHER_LANGUAGE_CONFIDENCE = float(os.getenv("KHMER_OTHER_LANGUAGE_CONFIDENCE", "0.8"))


def pick_model(requested: Optional[str], detected: Optional[str], preview: bool, confidence: float = 0.0) -> str:
    """Which model transcribes: the Khmer one for Khmer (asked for, detected, or not clearly something else)."""
    if KHMER_MODEL and not preview:
        if requested == "km":
            return KHMER_MODEL
        if requested is None:
            clearly_other = detected not in (None, "km", "en") and confidence >= OTHER_LANGUAGE_CONFIDENCE
            if not clearly_other:
                return KHMER_MODEL
    return PREVIEW_MODEL if preview else MODEL


def _detect(path: str) -> tuple:
    """The spoken language and how sure, from the fast model (only needed when a Khmer model is configured).
    The segments aren't read, so nothing is decoded: detection only."""
    try:
        _segments, info = _get_model(PREVIEW_MODEL).transcribe(path, beam_size=1, vad_filter=True)
        return getattr(info, "language", None), float(getattr(info, "language_probability", 0.0) or 0.0)
    except Exception:  # noqa: BLE001 - unknown: the Khmer model hears it
        return None, 0.0


def _preload_all() -> None:
    _get_model(PREVIEW_MODEL)  # small download first: live words work sooner on a fresh install
    _get_model(MODEL)
    if KHMER_MODEL:
        _get_model(KHMER_MODEL, KHMER_COMPUTE_TYPE)


@app.on_event("startup")
def _preload() -> None:
    """Download and load the models now (first start: minutes), not inside someone's first request."""
    if os.getenv("WHISPER_PRELOAD", "1") != "0":
        threading.Thread(target=_preload_all, daemon=True).start()


def _tts_available() -> bool:
    try:
        import voxcpm  # noqa: F401
    except ImportError:
        return False
    return True


@app.get("/health")
def health() -> dict:
    return {"status": "ok", "model": MODEL, "preview_model": PREVIEW_MODEL,
            "loaded": MODEL in _models, "preview_loaded": PREVIEW_MODEL in _models,
            "khmer_model": KHMER_MODEL or None, "khmer_loaded": bool(KHMER_MODEL) and KHMER_MODEL in _models,
            "tts": _tts_available(), "tts_model": TTS_MODEL if _tts_available() else None,
            "tts_loaded": "model" in _tts}


@app.get("/v1/models")
def models() -> dict:
    ids = [MODEL, PREVIEW_MODEL] + ([KHMER_MODEL] if KHMER_MODEL else []) + ([TTS_MODEL] if _tts_available() else [])
    return {"object": "list", "data": [{"id": i, "object": "model", "owned_by": "aicser-ai"} for i in ids]}


@app.post("/v1/audio/transcriptions")
def transcribe(
    file: UploadFile = File(...),
    model: str = Form(""),  # "preview": the fast model; anything else: WHISPER_MODEL (or the Khmer model)
    language: str = Form(""),
    authorization: str = Header(""),
) -> dict:
    _check_key(authorization)
    data = file.file.read(MAX_BYTES + 1)
    if len(data) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Audio too large")
    if not data:
        return {"text": ""}
    requested = _language(language)
    preview = model == "preview"
    with tempfile.NamedTemporaryFile(suffix=os.path.splitext(file.filename or "")[1] or ".wav") as tmp:
        tmp.write(data)
        tmp.flush()
        detected, confidence = _detect(tmp.name) if KHMER_MODEL and requested is None and not preview else (None, 0.0)
        chosen = pick_model(requested, detected, preview, confidence)
        whisper = _get_model(chosen, KHMER_COMPUTE_TYPE if chosen == KHMER_MODEL else COMPUTE_TYPE)
        segments, info = whisper.transcribe(
            tmp.name,
            # The Khmer fine-tune is told its language; Whisper detects when none was asked for.
            language="km" if chosen == KHMER_MODEL else requested,
            vad_filter=True,  # skip silence: no invented words on a quiet clip
            beam_size=1,
        )
        text = " ".join(segment.text.strip() for segment in segments).strip()
    return {"text": text, "language": getattr(info, "language", None) or requested, "model": chosen}


# ── Text to speech ─────────────────────────────────────────────────────────────────────────────────────

def _get_tts():
    loaded = _tts.get("model")
    if loaded is not None:
        return loaded
    with _tts_lock:
        if "model" not in _tts:
            from voxcpm import VoxCPM

            _tts["model"] = VoxCPM.from_pretrained(TTS_MODEL, load_denoiser=False)
        return _tts["model"]


def wav_bytes(samples, sample_rate: int) -> bytes:
    """Float samples (-1…1) as a 16-bit mono WAV file."""
    import numpy as np

    pcm = (np.clip(np.asarray(samples, dtype=np.float32).reshape(-1), -1.0, 1.0) * 32767).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()


def tts_prompt(text: str, instructions: str = "", speed: float = 1.0) -> str:
    """VoxCPM2 takes a voice description in brackets before the text ("(a warm, calm female voice)Hello")."""
    clean = " ".join((text or "").split())
    style = " ".join((instructions or "").split())
    if not style and speed and abs(speed - 1.0) > 0.05:
        style = "slightly faster" if speed > 1.0 else "slightly slower"
    return f"({style}){clean}" if style else clean


@app.post("/v1/audio/speech")
def speech(body: Dict[str, Any] = Body(...), authorization: str = Header("")) -> Response:
    """OpenAI-compatible text to speech: {"input": "...", "instructions": "a calm voice", "speed": 1.0} → WAV."""
    _check_key(authorization)
    if not _tts_available():
        raise HTTPException(status_code=503, detail="Text to speech is off (build the image with WITH_TTS=1).")
    text = str(body.get("input") or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Nothing to say.")
    if len(text) > MAX_TTS_CHARS:
        raise HTTPException(status_code=413, detail=f"Keep it under {MAX_TTS_CHARS} characters.")
    fmt = str(body.get("response_format") or "wav").lower()
    if fmt not in ("wav", "pcm"):
        raise HTTPException(status_code=400, detail="WAV only.")
    try:
        speed = float(body.get("speed") or 1.0)
    except (TypeError, ValueError):
        speed = 1.0
    tts = _get_tts()
    samples = tts.generate(text=tts_prompt(text, str(body.get("instructions") or body.get("voice_style") or ""), speed),
                           cfg_value=TTS_CFG, inference_timesteps=TTS_STEPS)
    rate = int(getattr(getattr(tts, "tts_model", None), "sample_rate", 48000))
    audio = wav_bytes(samples, rate)
    if fmt == "pcm":
        return Response(content=audio[44:], media_type="audio/pcm", headers={"X-Sample-Rate": str(rate)})
    return Response(content=audio, media_type="audio/wav")

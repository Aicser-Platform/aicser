"""AicserAI speech: speech to text and text to speech on this install, so audio never leaves it.

OpenAI-compatible routes, so the app server talks to it like any speech API:

- POST /v1/audio/transcriptions   TinyASR (tinyasr_engine.py) for its ~75 languages, the final text and live words
  alike, the spoken language detected when none is asked for. A language it doesn't have: Whisper when the image was
  built with WITH_WHISPER=1, else 422 so the app server can use another way. Optional Khmer engines take Khmer when
  asked for: KHMER_ENGINE=krama (built with KHMER_KRAMA=1) or KHMER_MODEL (a Whisper fine-tune).
- POST /v1/audio/speech           Piper TTS (fast CPU) for general speech, and optional VoxCPM2 (built with
  WITH_TTS=1) when Khmer text is detected. WAV out.
"""

from __future__ import annotations

import hmac
import io
import json
import logging
import os
import re
import tempfile
import threading
import wave
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import Body, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import Response

# tinyasr (default): TinyASR for every language it has; whisper: Whisper (and Moonshine) only, as before.
ENGINE = os.getenv("ASR_ENGINE", "tinyasr").strip().lower()
TINYASR_LIB = os.getenv("TINYASR_LIB", "/usr/local/lib/libtinyasr.so")
TINYASR_BUNDLED = os.getenv("TINYASR_BUNDLED", "/opt/tinyasr")  # packs built into the image
TINYASR_HOME = os.getenv("TINYASR_HOME", os.path.join(os.getenv("HF_HOME", "/models"), "tinyasr"))
TINYASR_DOWNLOAD = os.getenv("TINYASR_DOWNLOAD", "1") != "0"  # 0: only the packs built in (air-gapped)
TINYASR_LANGUAGES = [x for x in os.getenv("TINYASR_LANGUAGES", "").replace(" ", "").split(",") if x]  # "": all
TINYASR_PRELOAD = [x for x in os.getenv("TINYASR_PRELOAD", "en-km").replace(" ", "").split(",") if x]
TINYASR_THREADS = int(os.getenv("TINYASR_THREADS", str(min(4, os.cpu_count() or 1))))
TINYASR_MAX_PACKS = int(os.getenv("TINYASR_MAX_PACKS", "2"))
MODEL = os.getenv("WHISPER_MODEL", "large-v3-turbo")
PREVIEW_MODEL = os.getenv("WHISPER_PREVIEW_MODEL", "moonshine/tiny")
PREVIEW_FALLBACK_MODEL = os.getenv("WHISPER_PREVIEW_FALLBACK_MODEL", "base")
# KHMER_ENGINE=krama: Khmer goes to Krama Khmer ASR (khmer/, image built with KHMER_KRAMA=1), not a Whisper fine-tune.
KRAMA = "aicser-llm-kh"
KHMER_ENGINE = os.getenv("KHMER_ENGINE", "").strip().lower()
def _krama_installed() -> bool:
    import importlib.util

    return importlib.util.find_spec("torch") is not None and importlib.util.find_spec("transformers") is not None


if KHMER_ENGINE == "krama" and not _krama_installed():
    logging.getLogger(__name__).warning("KHMER_ENGINE=krama, but this image was built without KHMER_KRAMA=1: "
                                        "Khmer goes to Whisper")
    KHMER_ENGINE = ""
KHMER_MODEL = KRAMA if KHMER_ENGINE == "krama" else os.getenv("KHMER_MODEL", "").strip()
DEVICE = os.getenv("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.getenv("WHISPER_COMPUTE_TYPE", "int8")
# Khmer fine-tunes lose accuracy at int8 (Tha-ASR's card): full precision by default.
KHMER_COMPUTE_TYPE = os.getenv("KHMER_COMPUTE_TYPE", "float32")
API_KEY = os.getenv("WHISPER_API_KEY", "")
MAX_BYTES = int(os.getenv("WHISPER_MAX_BYTES", str(25 * 1024 * 1024)))

PIPER_VOICE = os.getenv("PIPER_VOICE", "en_US-lessac-medium")
PIPER_DATA_DIR = os.getenv("PIPER_DATA_DIR", os.path.join(os.getenv("HF_HOME", "/models"), "piper"))
TTS_MODEL = os.getenv("TTS_MODEL", "openbmb/VoxCPM2")
TTS_DEVICE = os.getenv("TTS_DEVICE", "cpu")
TTS_STEPS = int(os.getenv("TTS_STEPS", "6" if TTS_DEVICE == "cpu" else "10"))
TTS_CFG = float(os.getenv("TTS_CFG", "2.0"))
MAX_TTS_CHARS = int(os.getenv("TTS_MAX_CHARS", "2000"))

_KHMER_RE = re.compile(r"[\u1780-\u17FF]")

app = FastAPI(title="AicserAI speech", docs_url=None, redoc_url=None)
_models: Dict[str, Any] = {}
_lock = threading.Lock()
_tts: Dict[str, Any] = {}
_tts_lock = threading.Lock()
_piper: Dict[str, Any] = {}
_piper_lock = threading.Lock()
_tiny: Dict[str, Any] = {}
_tiny_lock = threading.Lock()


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


def _tinyasr():
    """The TinyASR engine, or None when it's off or this image has no library for it."""
    if ENGINE != "tinyasr":
        return None
    if "engine" not in _tiny:
        with _tiny_lock:
            if "engine" not in _tiny:
                engine = None
                if os.path.exists(TINYASR_LIB):
                    import tinyasr_engine as T

                    bundled = Path(TINYASR_BUNDLED) if os.path.isdir(TINYASR_BUNDLED) else None
                    files = T.Files(Path(TINYASR_HOME), bundled, TINYASR_DOWNLOAD)
                    engine = T.TinyASR(TINYASR_LIB, files, TINYASR_THREADS, TINYASR_MAX_PACKS, TINYASR_LANGUAGES)
                _tiny["engine"] = engine
    return _tiny["engine"]


def _whisper_installed() -> bool:
    try:
        import faster_whisper  # noqa: F401
    except ImportError:
        return False
    return True


def _words(words: str, prompt: str) -> List[str]:
    """Words that may be said: the JSON list the app server sends, else its Whisper prompt ("A, B, C.")."""
    if words:
        try:
            parsed = json.loads(words)
            if isinstance(parsed, list):
                return [str(w) for w in parsed if isinstance(w, str)][:500]
        except ValueError:
            pass
    return [w.strip() for w in prompt.strip().rstrip(".").split(",") if w.strip()][:500]


def _language(requested: str) -> Optional[str]:
    """"km-KH" → "km"; "" → None (detect)."""
    return (requested.split("-")[0].strip().lower() or None) if requested else None


# Generic Whisper often mistakes Khmer for another language (Chinese, Lao, Thai…), so with a Khmer model the Khmer
# model hears everything unless another language is detected this confidently. Khmer fine-tunes like Tha-ASR also
# transcribe English and mixed Khmer–English speech.
OTHER_LANGUAGE_CONFIDENCE = float(os.getenv("KHMER_OTHER_LANGUAGE_CONFIDENCE", "0.8"))


def _moonshine_available() -> bool:
    if not PREVIEW_MODEL.startswith("moonshine"):
        return False
    try:
        import moonshine_onnx  # noqa: F401
        return True
    except ImportError:
        return False


def _transcribe_moonshine(path: str) -> str:
    import moonshine_onnx

    out = moonshine_onnx.transcribe(path, model=PREVIEW_MODEL)
    if isinstance(out, (list, tuple)):
        return " ".join(str(x).strip() for x in out if str(x).strip()).strip()
    return str(out or "").strip()


def pick_model(requested: Optional[str], detected: Optional[str], preview: bool, confidence: float = 0.0) -> str:
    """Which model transcribes: Moonshine for fast English previews (when available), Khmer model for Khmer, else WHISPER_MODEL."""
    if preview:
        if KHMER_MODEL == KRAMA and requested == "km":
            return KRAMA  # a phrase at a time is short: Krama keeps up on a CPU, Whisper's preview can't read Khmer
        if _moonshine_available() and requested in (None, "en"):
            return PREVIEW_MODEL
        return PREVIEW_FALLBACK_MODEL if PREVIEW_MODEL.startswith("moonshine") else PREVIEW_MODEL
    if KHMER_MODEL:
        if requested == "km":
            return KHMER_MODEL
        if requested is None:
            clearly_other = detected not in (None, "km", "en") and confidence >= OTHER_LANGUAGE_CONFIDENCE
            if not clearly_other:
                return KHMER_MODEL
    return MODEL


def _detect(path: str) -> tuple:
    """The spoken language and how sure, from the fast model (only needed when a Khmer model is configured).
    The segments aren't read, so nothing is decoded: detection only."""
    try:
        detect_model = PREVIEW_FALLBACK_MODEL if PREVIEW_MODEL.startswith("moonshine") else PREVIEW_MODEL
        _segments, info = _get_model(detect_model).transcribe(path, beam_size=1, vad_filter=True)
        return getattr(info, "language", None), float(getattr(info, "language_probability", 0.0) or 0.0)
    except Exception:  # noqa: BLE001 - unknown: the Khmer model hears it
        return None, 0.0


def _preload_all() -> None:
    engine = _tinyasr()
    if engine is not None:
        try:
            engine.preload(TINYASR_PRELOAD)
        except Exception as exc:  # noqa: BLE001 - loaded again on first use
            logging.getLogger(__name__).warning("TinyASR preload: %s", exc)
    if KHMER_MODEL == KRAMA:
        from khmer import backend

        backend.warm()
    if engine is not None or not _whisper_installed():
        return
    if not _moonshine_available():
        _get_model(PREVIEW_FALLBACK_MODEL if PREVIEW_MODEL.startswith("moonshine") else PREVIEW_MODEL)
    _get_model(MODEL)
    if KHMER_MODEL and KHMER_MODEL != KRAMA:
        _get_model(KHMER_MODEL, KHMER_COMPUTE_TYPE)


@app.on_event("startup")
def _preload() -> None:
    """Download and load the models now (first start: minutes), not inside someone's first request."""
    if os.getenv("WHISPER_PRELOAD", "1") != "0":
        threading.Thread(target=_preload_all, daemon=True).start()


# Writing systems Piper's Latin-script voices can't read; the voice's own language decides the rest.
_NON_LATIN = re.compile(r"[\u1780-\u17FF\u0E00-\u0EFF\u1000-\u109F\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF"
                        r"\u0600-\u06FF\u0900-\u097F\u0400-\u04FF\u0590-\u05FF]")


def piper_speaks(text: str) -> bool:
    """Whether the configured Piper voice can read this text: mostly letters of its own (Latin) script."""
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return True
    other = sum(1 for ch in letters if _NON_LATIN.match(ch))
    return other / len(letters) < 0.3


def _piper_available() -> bool:
    try:
        import piper  # noqa: F401
    except ImportError:
        return False
    return True


def _tts_available() -> bool:
    try:
        import voxcpm  # noqa: F401
    except ImportError:
        return False
    return True


def _any_tts_available() -> bool:
    return _piper_available() or _tts_available()


@app.get("/health")
def health() -> dict:
    engine = _tinyasr()
    return {"status": "ok",
            "tinyasr": engine is not None, "tinyasr_loaded": engine.loaded() if engine else [],
            "whisper": _whisper_installed(), "model": MODEL, "preview_model": PREVIEW_MODEL if _moonshine_available() else PREVIEW_FALLBACK_MODEL,
            "moonshine": _moonshine_available(),
            "loaded": MODEL in _models,
            "preview_loaded": _moonshine_available() or PREVIEW_FALLBACK_MODEL in _models or PREVIEW_MODEL in _models,
            "khmer_model": KHMER_MODEL or None, "khmer_loaded": bool(KHMER_MODEL) and KHMER_MODEL in _models,
            "tts": _any_tts_available(),
            "piper": _piper_available(),
            "piper_voice": PIPER_VOICE if _piper_available() else None,
            "voxcpm": _tts_available(),
            "tts_model": (PIPER_VOICE if _piper_available() else TTS_MODEL) if _any_tts_available() else None,
            "tts_loaded": ("voice" in _piper) or ("model" in _tts)}


@app.get("/v1/models")
def models() -> dict:
    ids = ["tinyasr"] if _tinyasr() is not None else []
    if _whisper_installed():
        ids += [MODEL, PREVIEW_MODEL if _moonshine_available() else PREVIEW_FALLBACK_MODEL]
    if KHMER_MODEL:
        ids.append(KHMER_MODEL)
    if _piper_available():
        ids.append(f"piper/{PIPER_VOICE}")
    if _tts_available():
        ids.append(TTS_MODEL)
    return {"object": "list", "data": [{"id": i, "object": "model", "owned_by": "aicser-ai"} for i in ids]}


# Whisper reads at most ~224 tokens of prompt; longer only pushes out the words that matter.
MAX_PROMPT_CHARS = 600


@app.post("/v1/audio/transcriptions")
def transcribe(
    file: UploadFile = File(...),
    model: str = Form(""),  # "preview": the fast model; anything else: WHISPER_MODEL (or the Khmer model)
    language: str = Form(""),
    prompt: str = Form(""),  # words that may be said (names, products, field names): spelled the way they're written
    words: str = Form(""),  # the same words as a JSON list, for TinyASR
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
    khmer_engine = bool(KHMER_MODEL) and requested == "km"
    engine = _tinyasr()
    if engine is not None and not khmer_engine and (requested is None or engine.covers(requested)):
        import tinyasr_engine as T

        try:
            text, heard = engine.transcribe(T.audio_chunks(data), requested, _words(words, prompt), preview)
        except Exception as exc:  # noqa: BLE001 - said plainly; the app server decides what to do next
            logging.getLogger(__name__).warning("TinyASR: %s", exc)
            raise HTTPException(status_code=500, detail="Speech to text failed.") from exc
        return {"text": text, "language": heard or requested, "model": "tinyasr"}
    if not khmer_engine and not _whisper_installed():
        raise HTTPException(status_code=422, detail="No voice for this language here.")
    with tempfile.NamedTemporaryFile(suffix=os.path.splitext(file.filename or "")[1] or ".wav") as tmp:
        tmp.write(data)
        tmp.flush()
        detected, confidence = _detect(tmp.name) if KHMER_MODEL and requested is None and not preview else (None, 0.0)
        chosen = pick_model(requested, detected, preview, confidence)
        if chosen.startswith("moonshine"):
            text = _transcribe_moonshine(tmp.name)
            return {"text": text, "language": requested or "en", "model": chosen}
        if chosen == KRAMA:
            from khmer import backend

            return {"text": backend.transcribe(tmp.name), "language": "km", "model": chosen}
        whisper = _get_model(chosen, KHMER_COMPUTE_TYPE if chosen == KHMER_MODEL else COMPUTE_TYPE)
        segments, info = whisper.transcribe(
            tmp.name,
            # The Khmer fine-tune is told its language; Whisper detects when none was asked for.
            language="km" if chosen == KHMER_MODEL else requested,
            vad_filter=True,  # skip silence: no invented words on a quiet clip
            beam_size=1,
            initial_prompt=prompt.strip()[:MAX_PROMPT_CHARS] or None,
        )
        text = " ".join(segment.text.strip() for segment in segments).strip()
    return {"text": text, "language": getattr(info, "language", None) or requested, "model": chosen}


# ── Text to speech ─────────────────────────────────────────────────────────────────────────────────────

def _get_piper():
    loaded = _piper.get("voice")
    if loaded is not None:
        return loaded
    with _piper_lock:
        if "voice" not in _piper:
            from piper.voice import PiperVoice

            data_dir = Path(PIPER_DATA_DIR)
            onnx_path = Path(os.getenv("PIPER_MODEL_PATH", "") or (data_dir / f"{PIPER_VOICE}.onnx"))
            if not onnx_path.exists():
                from piper.download_voices import download_voice

                data_dir.mkdir(parents=True, exist_ok=True)
                download_voice(PIPER_VOICE, data_dir)
            _piper["voice"] = PiperVoice.load(str(onnx_path))
        return _piper["voice"]


def _piper_wav(text: str, speed: float = 1.0) -> bytes:
    from piper.config import SynthesisConfig

    voice = _get_piper()
    buf = io.BytesIO()
    syn_cfg = SynthesisConfig(length_scale=1.0 / max(0.5, min(2.0, speed))) if speed and abs(speed - 1.0) > 0.05 else None
    with wave.open(buf, "wb") as w:
        voice.synthesize_wav(text, w, syn_config=syn_cfg)
    return buf.getvalue()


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
    """OpenAI-compatible text to speech: Piper TTS (fast CPU) by default, optional VoxCPM2 for Khmer → WAV."""
    _check_key(authorization)
    if not _any_tts_available():
        raise HTTPException(status_code=503, detail="Text to speech is off (install piper-tts or build with WITH_TTS=1).")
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

    use_voxcpm = (_KHMER_RE.search(text) is not None and _tts_available()) or not _piper_available()
    if not use_voxcpm and not piper_speaks(text):
        # The Piper voice would read these letters as noise: say so, and the app uses a voice for the language instead.
        raise HTTPException(status_code=422, detail="No voice for this language here.")
    if use_voxcpm:
        tts = _get_tts()
        samples = tts.generate(text=tts_prompt(text, str(body.get("instructions") or body.get("voice_style") or ""), speed),
                               cfg_value=TTS_CFG, inference_timesteps=TTS_STEPS)
        rate = int(getattr(getattr(tts, "tts_model", None), "sample_rate", 48000))
        audio = wav_bytes(samples, rate)
    else:
        audio = _piper_wav(text, speed)
        with wave.open(io.BytesIO(audio)) as w:
            rate = w.getframerate()

    if fmt == "pcm":
        return Response(content=audio[44:], media_type="audio/pcm", headers={"X-Sample-Rate": str(rate)})
    return Response(content=audio, media_type="audio/wav")

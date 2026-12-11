"""Sound for a film, made from numbers: background music and effects are computed here as waveforms, so there is
nothing to licence and no service to call. Music is a list of notes (a score): either one of the moods below, or one
written out by the model or a person:

    {"tempo": 96, "loop_beats": 16, "tracks": [{"instrument": "piano", "notes": [[beat, length, midi, loudness], …]}]}
"""

from __future__ import annotations

import io
import wave
from typing import Any, Dict, List, Optional, Tuple

import numpy as np

RATE = 44100
INSTRUMENTS = ("piano", "pad", "bass", "pluck", "drum")
EFFECTS = ("whoosh", "pop", "chime", "click", "impact", "rise")
MAX_NOTES = 2000

# (tempo, four chords as midi roots + minor?, plucked pattern?, drums?)
MOODS: Dict[str, Dict[str, Any]] = {
    "calm": {"tempo": 72, "chords": [(60, 0), (57, 1), (53, 0), (55, 0)], "pluck": False, "drum": False},
    "upbeat": {"tempo": 112, "chords": [(60, 0), (55, 0), (57, 1), (53, 0)], "pluck": True, "drum": True},
    "corporate": {"tempo": 96, "chords": [(62, 0), (57, 0), (59, 1), (55, 0)], "pluck": True, "drum": False},
    "inspiring": {"tempo": 84, "chords": [(57, 1), (53, 0), (60, 0), (55, 0)], "pluck": True, "drum": False},
    "serious": {"tempo": 66, "chords": [(57, 1), (50, 1), (53, 0), (52, 1)], "pluck": False, "drum": False},
}


def mood_score(mood: str) -> Optional[Dict[str, Any]]:
    """A 16-beat loop for a mood, as notes; None for silence."""
    m = MOODS.get(mood)
    if not m:
        return None
    pad: List[list] = []
    bass: List[list] = []
    pluck: List[list] = []
    drum: List[list] = []
    for bar, (root, minor) in enumerate(m["chords"]):
        at = bar * 4
        chord = [root, root + (3 if minor else 4), root + 7]
        pad += [[at, 4, n, 0.35] for n in chord]
        bass += [[at, 2.5, root - 24, 0.6], [at + 2.5, 1.5, root - 24, 0.4]]
        if m["pluck"]:
            arp = [chord[0], chord[1], chord[2], chord[0] + 12]
            pluck += [[at + i * 0.5, 0.5, arp[(i * 3) % 4] + 12, 0.3 + 0.1 * (i % 2 == 0)] for i in range(8)]
        if m["drum"]:
            drum += [[at + b, 0.25, 36 if b % 2 == 0 else 42, 0.4] for b in range(4)]
    tracks = [{"instrument": "pad", "notes": pad}, {"instrument": "bass", "notes": bass}]
    if pluck:
        tracks.append({"instrument": "pluck", "notes": pluck})
    if drum:
        tracks.append({"instrument": "drum", "notes": drum})
    return {"tempo": m["tempo"], "loop_beats": 16, "tracks": tracks}


def clean_score(raw: Any) -> Optional[Dict[str, Any]]:
    """A score safe to play: known instruments, sane numbers. None when there is nothing to play."""
    if not isinstance(raw, dict):
        return None

    def num(v: Any, lo: float, hi: float, default: float) -> float:
        try:
            f = float(v)
        except (TypeError, ValueError):
            return default
        return min(hi, max(lo, f)) if np.isfinite(f) else default

    tracks, total = [], 0
    for t in (raw.get("tracks") or [])[:8]:
        if not isinstance(t, dict):
            continue
        notes = []
        for n in t.get("notes") or []:
            if isinstance(n, (list, tuple)) and len(n) >= 3 and total < MAX_NOTES:
                notes.append([num(n[0], 0, 256, 0), num(n[1], 0.05, 32, 1), num(n[2], 21, 108, 60),
                              num(n[3] if len(n) > 3 else 0.5, 0, 1, 0.5)])
                total += 1
        if notes:
            tracks.append({"instrument": t.get("instrument") if t.get("instrument") in INSTRUMENTS else "piano", "notes": notes})
    if not tracks:
        return None
    end = max(n[0] + n[1] for t in tracks for n in t["notes"])
    return {"tempo": num(raw.get("tempo"), 40, 200, 90), "loop_beats": num(raw.get("loop_beats"), 1, 256, max(1.0, float(np.ceil(end)))),
            "tracks": tracks}


def _note(instrument: str, midi: float, seconds: float, loud: float) -> np.ndarray:
    tail = {"piano": 0.9, "pluck": 0.4, "pad": 0.8, "bass": 0.15, "drum": 0.2}[instrument]
    n = int((seconds + tail) * RATE)
    t = np.arange(n) / RATE
    f = 440.0 * 2 ** ((midi - 69) / 12)
    if instrument == "drum":
        if midi < 40:  # kick
            out = np.sin(2 * np.pi * (45 * t + 60 * (1 - np.exp(-t * 30)) / 30)) * np.exp(-t * 14)
        else:  # hat
            out = np.random.default_rng(7).standard_normal(n) * np.exp(-t * 60) * 0.3
        return out * loud
    if instrument == "pad":
        out = sum(np.sin(2 * np.pi * f * d * t) for d in (0.997, 1.0, 1.003)) / 3 + 0.25 * np.sin(4 * np.pi * f * t)
        env = np.minimum(1, t / 0.6) * np.minimum(1, np.maximum(0, (seconds + tail - t) / tail))
    elif instrument == "bass":
        out = np.sin(2 * np.pi * f * t) + 0.3 * np.sin(4 * np.pi * f * t)
        env = np.minimum(1, t / 0.02) * np.minimum(1, np.maximum(0, (seconds + tail - t) / tail))
    else:
        out = sum(np.sin(2 * np.pi * f * k * t) * a * np.exp(-t * d * k) for k, a, d in ((1, 1, 2.2), (2, .45, 2.6), (3, .2, 3), (4, .1, 3.4)))
        env = np.minimum(1, t / 0.005) * np.minimum(1, np.maximum(0, (seconds + tail - t) / tail))
        if instrument == "pluck":
            env = env * np.exp(-t * 4)
    return out * env * loud


def play(score: Dict[str, Any], seconds: float) -> np.ndarray:
    """The score, looped to fill ``seconds``, as mono samples around ±1."""
    beat = 60.0 / score["tempo"]
    loop = score["loop_beats"] * beat
    one = np.zeros(int((loop + 4) * RATE) + 1)
    for t in score["tracks"]:
        gain = {"pad": 0.22, "bass": 0.35, "pluck": 0.35, "piano": 0.4, "drum": 0.35}[t["instrument"]]
        for start, length, midi, loud in t["notes"]:
            if start >= score["loop_beats"]:
                continue
            wav = _note(t["instrument"], midi, min(length * beat, loop), loud) * gain
            at = int(start * beat * RATE)
            end = min(len(one), at + len(wav))
            one[at:end] += wav[:end - at]
    total = int(seconds * RATE)
    out = np.zeros(total)
    step, at = max(1, int(loop * RATE)), 0
    while at < total:
        end = min(total, at + len(one))
        out[at:end] += one[:end - at]
        at += step
    peak = float(np.max(np.abs(out))) if total else 0
    out = out / peak if peak > 1e-9 else out
    fade = min(total, int(1.5 * RATE))
    if fade:
        out[:fade // 3] *= np.linspace(0, 1, fade // 3)
        out[-fade:] *= np.linspace(1, 0, fade)
    return out


def effect(kind: str) -> np.ndarray:
    def t(sec: float) -> np.ndarray:
        return np.arange(int(sec * RATE)) / RATE

    rng = np.random.default_rng(3)
    if kind in ("whoosh", "rise"):
        x = t(0.7 if kind == "whoosh" else 1.4)
        noise = rng.standard_normal(len(x))
        smooth = np.convolve(noise, np.ones(24) / 24, mode="same")
        shape = np.sin(np.pi * x / x[-1]) ** 2 if kind == "whoosh" else (x / x[-1]) ** 2 * np.minimum(1, (x[-1] - x) / 0.05)
        return smooth * shape * 1.6
    if kind == "chime":
        x = t(1.4)
        return sum(np.sin(2 * np.pi * f * x) * np.exp(-x * 3.5) for f in (880, 1318.5, 1760)) / 3
    if kind == "impact":
        x = t(0.9)
        return np.sin(2 * np.pi * (50 * x + 40 * (1 - np.exp(-x * 20)) / 20)) * np.exp(-x * 5)
    if kind == "click":
        x = t(0.05)
        return np.sin(2 * np.pi * 1800 * x) * np.exp(-x * 120)
    x = t(0.16)  # pop
    return np.sin(2 * np.pi * (300 * x + 1600 * x * x)) * np.exp(-x * 22)


def mix(seconds: float, *, voices: List[Tuple[float, np.ndarray]], music: Optional[np.ndarray],
        effects: List[Tuple[float, str]], music_level: float = 0.22) -> bytes:
    """One WAV: the voice on top, the music lowered while it speaks, the effects at their moments."""
    total = int(seconds * RATE)
    out = np.zeros(total)
    talking = np.zeros(total)
    for at, wav in voices:
        i = int(at * RATE)
        end = min(total, i + len(wav))
        if end > i:
            out[i:end] += wav[:end - i]
            talking[i:end] = 1
    if music is not None and total:
        step = RATE // 20  # the lowering follows the voice smoothly: half a second either way
        coarse = talking[::step]
        soft = np.convolve(coarse, np.ones(11) / 11, mode="same")
        duck = np.interp(np.arange(total), np.arange(len(soft)) * step, soft)
        out += music[:total] * (music_level * (1 - 0.65 * np.clip(duck, 0, 1)))
    for at, kind in effects:
        wav = effect(kind) * 0.35
        i = int(at * RATE)
        end = min(total, i + len(wav))
        if 0 <= i < end:
            out[i:end] += wav[:end - i]
    pcm = (np.tanh(out) * 32000).astype("<i2")
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm.tobytes())
    return buf.getvalue()

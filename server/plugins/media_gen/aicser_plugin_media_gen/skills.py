"""Media skills: image generation (provider HTTP API) and short-video storyboards (offline)."""

from __future__ import annotations

import math
import os
import re
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

import httpx

DEFAULT_BASE_URL = "https://api.openai.com/v1"
DEFAULT_MODEL = "gpt-image-1"
ALLOWED_SIZES = {"1024x1024", "1024x1536", "1536x1024"}
MAX_PROMPT_CHARS = 4000
MAX_IMAGES = 4
REQUEST_TIMEOUT_S = 120.0

FORMATS = ("ad", "ugc", "talking_head", "explainer")
ASPECT_RATIOS = ("9:16", "1:1", "16:9", "4:5")
SPOKEN_WORDS_PER_SECOND = 2.5

# Beat sheets per format: (beat, share of runtime, default shot, guidance for the voice-over).
_BEATS: Dict[str, List[tuple[str, float, str, str]]] = {
    "ad": [
        ("hook", 0.10, "close-up, bold motion", "Open on the pain or the payoff in one line."),
        ("problem", 0.20, "medium shot, real setting", "Show the problem the viewer recognises."),
        ("solution", 0.30, "product demo, over-the-shoulder", "Show the product solving it."),
        ("proof", 0.20, "testimonial or metric overlay", "One number, review or before/after."),
        ("call_to_action", 0.20, "logo + offer card", "Say exactly what to do next."),
    ],
    "ugc": [
        ("hook", 0.12, "selfie, handheld", "Speak to camera like a friend: 'I didn't expect…'"),
        ("story", 0.38, "selfie + cutaways", "Your honest experience before and after."),
        ("demo", 0.30, "hands-on close-ups", "Show it in use, unpolished."),
        ("call_to_action", 0.20, "selfie, caption sticker", "Tell people where to get it."),
    ],
    "talking_head": [
        ("hook", 0.10, "head and shoulders, eye line to lens", "State the one idea of the video."),
        ("point", 0.70, "head and shoulders, punch-in on key lines", "Make the argument, one point per beat."),
        ("call_to_action", 0.20, "head and shoulders, lower third", "Close with the next step."),
    ],
    "explainer": [
        ("intro", 0.15, "title card + narrator", "What this explains and why it matters."),
        ("steps", 0.65, "diagram / screen recording", "Walk through each step in order."),
        ("recap", 0.20, "summary card", "Repeat the key takeaway and the next step."),
    ],
}


class MediaGenError(RuntimeError):
    """A provider or input problem the agent can report back to the person."""


def _setting(config: Optional[Dict[str, Any]], key: str, env: str, default: Optional[str] = None) -> Optional[str]:
    value = (config or {}).get(key)
    if value:
        return str(value)
    return os.getenv(env) or default


def _validated_base_url(raw: str) -> str:
    """Admin-configured provider endpoint: http(s) only, no embedded credentials or fragments."""
    parsed = urlparse(raw.strip())
    if parsed.scheme not in ("https", "http") or not parsed.hostname:
        raise MediaGenError("Image provider URL must be an http(s) URL")
    if parsed.username or parsed.password or parsed.fragment:
        raise MediaGenError("Image provider URL must not contain credentials or fragments")
    if parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1") and not os.getenv(
        "AICSER_MEDIA_ALLOW_HTTP"
    ):
        # Plain HTTP only for local/air-gapped model servers the admin opted into.
        raise MediaGenError("Image provider URL must use https (set AICSER_MEDIA_ALLOW_HTTP for a private server)")
    return raw.rstrip("/")


async def generate_image(
    prompt: str,
    *,
    style: Optional[str] = None,
    size: str = "1024x1024",
    count: int = 1,
    config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
    caller: Any = None,
) -> Dict[str, Any]:
    """Generate images through an OpenAI-compatible images endpoint, or, when the plug-in has none of its own, with
    the organization's image model (Settings › AI › Pictures).

    Returns ``{"status": "ok", "images": [{"b64_json"|"url": ...}], ...}`` or ``{"status": "unavailable"}`` when no
    provider key is configured, so the agent can say so instead of failing the task.
    """
    text = (prompt or "").strip()
    if not text:
        raise MediaGenError("A prompt is required")
    if len(text) > MAX_PROMPT_CHARS:
        raise MediaGenError(f"Prompt is longer than {MAX_PROMPT_CHARS} characters")
    if size not in ALLOWED_SIZES:
        raise MediaGenError(f"size must be one of {sorted(ALLOWED_SIZES)}")
    n = max(1, min(int(count or 1), MAX_IMAGES))

    api_key = _setting(config, "api_key", "AICSER_MEDIA_API_KEY") or os.getenv("OPENAI_API_KEY")
    if not api_key:
        # The organization's own picture setting (one place for every picture Aicser makes).
        if caller is not None:
            from src.core.image_generation import generate

            shape = "portrait" if size == "1024x1536" else "landscape" if size == "1536x1024" else "square"
            styled = f"{text}\n\nStyle: {style.strip()}" if style and style.strip() else text
            made = [m for m in [await generate(caller, styled, shape) for _ in range(n)] if m]
            if made:
                return {"status": "ok", "provider_model": made[0].get("credit"), "size": size, "prompt": styled,
                        "images": [{"data_uri": m["src"], "mime_type": m["src"][5:].split(";")[0]} for m in made]}
        return {
            "status": "unavailable",
            "reason": "Picture making is off. An administrator can turn it on in Settings › AI › Pictures; until then, "
                      "draw the picture as an SVG instead.",
        }
    base_url = _validated_base_url(_setting(config, "base_url", "AICSER_MEDIA_BASE_URL", DEFAULT_BASE_URL) or "")
    model = _setting(config, "model", "AICSER_MEDIA_MODEL", DEFAULT_MODEL) or DEFAULT_MODEL
    full_prompt = f"{text}\n\nStyle: {style.strip()}" if style and style.strip() else text

    async with httpx.AsyncClient(timeout=REQUEST_TIMEOUT_S, transport=transport, follow_redirects=False) as client:
        resp = await client.post(
            f"{base_url}/images/generations",
            headers={"Authorization": f"Bearer {api_key}"},
            json={"model": model, "prompt": full_prompt, "size": size, "n": n},
        )
    if resp.status_code >= 400:
        # Never echo the key; surface the provider's own message only.
        detail = ""
        try:
            detail = str((resp.json().get("error") or {}).get("message") or "")[:300]
        except Exception:
            detail = resp.text[:300]
        raise MediaGenError(f"Image provider returned {resp.status_code}: {detail}".strip())

    images = []
    for item in (resp.json().get("data") or [])[:n]:
        if item.get("b64_json"):
            images.append({"b64_json": item["b64_json"], "mime_type": "image/png"})
        elif item.get("url"):
            images.append({"url": item["url"]})
    return {"status": "ok", "provider_model": model, "size": size, "prompt": full_prompt, "images": images}


def _sentences(script: str) -> List[str]:
    parts = re.split(r"(?<=[.!?])\s+|\n+", script.strip())
    return [p.strip() for p in parts if p.strip()]


def _round(x: float) -> float:
    return round(x, 1)


def plan_short_video(
    brief: str,
    *,
    format: str = "ad",
    duration_seconds: int = 30,
    aspect_ratio: str = "9:16",
    script: Optional[str] = None,
) -> Dict[str, Any]:
    """Build a timed storyboard. Deterministic and offline: the agent fills the creative lines from here."""
    fmt = (format or "ad").strip().lower().replace("-", "_")
    if fmt not in FORMATS:
        raise MediaGenError(f"format must be one of {list(FORMATS)}")
    if aspect_ratio not in ASPECT_RATIOS:
        raise MediaGenError(f"aspect_ratio must be one of {list(ASPECT_RATIOS)}")
    duration = max(6, min(int(duration_seconds or 30), 180))
    topic = (brief or "").strip()
    if not topic and not (script or "").strip():
        raise MediaGenError("A brief or a script is required")

    scenes: List[Dict[str, Any]] = []
    lines = _sentences(script) if script else []
    if lines:
        # Script given: one scene per sentence, timed by spoken length, scaled to the runtime.
        words = [max(1, len(line.split())) for line in lines]
        total_words = sum(words)
        spoken = total_words / SPOKEN_WORDS_PER_SECOND
        scale = duration / spoken if spoken > 0 else 1.0
        t = 0.0
        beats = _BEATS[fmt]
        for i, (line, w) in enumerate(zip(lines, words)):
            length = (w / SPOKEN_WORDS_PER_SECOND) * scale
            beat = beats[min(len(beats) - 1, math.floor(i * len(beats) / len(lines)))]
            scenes.append({
                "index": i + 1,
                "start": _round(t),
                "end": _round(min(duration, t + length)),
                "beat": beat[0],
                "shot": beat[2],
                "voice_over": line,
                "on_screen_text": line if len(line) <= 60 else line[:57].rstrip() + "…",
            })
            t += length
        scenes[-1]["end"] = float(duration)
    else:
        t = 0.0
        for i, (beat, share, shot, guidance) in enumerate(_BEATS[fmt]):
            length = duration * share
            scenes.append({
                "index": i + 1,
                "start": _round(t),
                "end": _round(t + length),
                "beat": beat,
                "shot": shot,
                "voice_over": guidance,
                "on_screen_text": "",
            })
            t += length
        scenes[-1]["end"] = float(duration)

    return {
        "status": "ok",
        "brief": topic,
        "format": fmt,
        "aspect_ratio": aspect_ratio,
        "duration_seconds": duration,
        "scenes": scenes,
        "notes": [
            "Captions on: most short video is watched muted.",
            "Put the hook in the first 2 seconds.",
            "Use generate_image for key frames or thumbnails.",
        ],
    }

"""A deck as a narrated video: each slide drawn as it is in Slides, shown for as long as its speaker notes take to
read (or a few seconds without notes), with a short fade between slides, in MP4 (H.264 + AAC) that plays anywhere.

No video model: the slides are drawn by the same page that shows them, the voice is the read-aloud voice, and ffmpeg
(a separate program in the server image) puts them together. The video is saved to Drive.
"""

from __future__ import annotations

import asyncio
import logging
import os
import re
import shutil
import tempfile
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

WIDTH, HEIGHT = 1920, 1080
FADE = 0.4
MIN_SECONDS, MAX_SECONDS = 3.0, 90.0
PAUSE_AFTER_VOICE = 0.8
MAX_SLIDES = 30


class VideoError(RuntimeError):
    """Something a person can act on (no ffmpeg, no slides, no access)."""


def ffmpeg_path() -> Optional[str]:
    return shutil.which("ffmpeg")


async def _run(*args: str) -> str:
    proc = await asyncio.create_subprocess_exec(*args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    out, err = await proc.communicate()
    if proc.returncode != 0:
        raise VideoError(f"ffmpeg failed: {err.decode(errors='replace')[-400:]}")
    return (out or b"").decode(errors="replace") + (err or b"").decode(errors="replace")


def _duration_from(text: str) -> Optional[float]:
    match = re.search(r"Duration: (\d+):(\d+):(\d+(?:\.\d+)?)", text)
    return int(match.group(1)) * 3600 + int(match.group(2)) * 60 + float(match.group(3)) if match else None


async def audio_seconds(ffmpeg: str, path: str) -> Optional[float]:
    proc = await asyncio.create_subprocess_exec(ffmpeg, "-hide_banner", "-i", path, stdout=asyncio.subprocess.PIPE,
                                                stderr=asyncio.subprocess.PIPE)
    _, err = await proc.communicate()
    return _duration_from((err or b"").decode(errors="replace"))


def slide_seconds(voice: Optional[float], default: float) -> float:
    """How long a slide stays: its voice-over and a short pause, or the default; within sensible bounds."""
    raw = (voice + PAUSE_AFTER_VOICE) if voice else default
    return round(max(MIN_SECONDS, min(MAX_SECONDS, raw)), 2)


def notes_text(slide: Dict[str, Any]) -> str:
    return re.sub(r"\s+", " ", str(slide.get("notes") or "")).strip()[:2000]


async def make(body: Dict[str, Any], *, voice: bool = True, seconds: float = 6.0) -> bytes:
    """The MP4 for a presentation body. Raises VideoError."""
    from src.modules.exports.slide_images import render_slide_images

    ffmpeg = ffmpeg_path()
    if not ffmpeg:
        raise VideoError("Video export needs ffmpeg on the server, and it isn't installed here.")
    slides = list((body or {}).get("slides") or [])[:MAX_SLIDES]
    if not slides:
        raise VideoError("The presentation has no slides.")
    images = await render_slide_images({**body, "slides": slides}, max_slides=MAX_SLIDES, quality=92, scale=2)
    if not any(images):
        raise VideoError("The slides couldn't be drawn.")
    speak = None
    if voice:
        try:
            from src.modules.ai.services.speech import try_speak as speak  # type: ignore
        except Exception:  # noqa: BLE001 - Community or no speech: silent video
            speak = None
    work = tempfile.mkdtemp(prefix="deck-video-")
    try:
        parts: List[str] = []
        for i, (slide, img) in enumerate(zip(slides, images)):
            if not img:
                continue
            pic = os.path.join(work, f"s{i}.jpg")
            with open(pic, "wb") as fh:
                fh.write(img)
            sound, length = None, None
            said = notes_text(slide) if speak else ""
            if said:
                got = await speak(said)
                if got:
                    sound = os.path.join(work, f"a{i}.{'mp3' if got[1] == 'audio/mpeg' else 'wav'}")
                    with open(sound, "wb") as fh:
                        fh.write(got[0])
                    length = await audio_seconds(ffmpeg, sound)
            dur = slide_seconds(length, seconds)
            part = os.path.join(work, f"p{i}.mp4")
            video_filter = (f"scale={WIDTH}:{HEIGHT}:force_original_aspect_ratio=decrease,"
                            f"pad={WIDTH}:{HEIGHT}:(ow-iw)/2:(oh-ih)/2:color=white,format=yuv420p,"
                            f"fade=t=in:st=0:d={FADE},fade=t=out:st={max(0.0, dur - FADE)}:d={FADE}")
            args = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-loop", "1", "-framerate", "30", "-t", str(dur),
                    "-i", pic]
            # Every part carries a sound track (silence where there's no voice), so the parts join cleanly.
            args += ["-i", sound] if sound else ["-f", "lavfi", "-t", str(dur), "-i", "anullsrc=r=44100:cl=stereo"]
            args += ["-filter:v", video_filter, "-filter:a", f"apad,atrim=0:{dur},aresample=44100",
                     "-c:v", "libx264", "-preset", "veryfast", "-tune", "stillimage", "-r", "30",
                     "-c:a", "aac", "-b:a", "128k", "-ac", "2", "-shortest", part]
            await _run(*args)
            parts.append(part)
        if not parts:
            raise VideoError("The slides couldn't be drawn.")
        listing = os.path.join(work, "parts.txt")
        with open(listing, "w") as fh:
            fh.writelines(f"file '{p}'\n" for p in parts)
        out = os.path.join(work, "deck.mp4")
        await _run(ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", listing,
                   "-c", "copy", "-movflags", "+faststart", out)
        with open(out, "rb") as fh:
            return fh.read()
    finally:
        shutil.rmtree(work, ignore_errors=True)

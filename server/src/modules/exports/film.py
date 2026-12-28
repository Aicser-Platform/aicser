"""A short film from a brief, without a video model: the AI writes the script (scenes: words said, what is seen,
music, effects), draws every scene as an SVG animated with CSS keyframes, the headless browser photographs each scene
frame by frame, the words are read aloud and become subtitles, and ffmpeg puts it together.

The film itself is plain data (kept with the video), so any part can be changed and the film made again:

    {"title", "orientation", "colors": [...], "music": mood | "none", "score": null | {...}, "voice": true,
     "subtitles": true, "srt": null | "edited SRT", "scenes": [{"narration", "visual", "seconds", "svg", "sfx": [{"at", "kind"}]}]}
"""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import shutil
import tempfile
from typing import Any, Dict, List, Optional, Tuple

from src.modules.exports import film_sound as FS
from src.modules.exports.deck_video import VideoError, ffmpeg_path

logger = logging.getLogger(__name__)

SIZES = {"landscape": (1280, 720), "portrait": (720, 1280), "square": (960, 960)}
FPS = 24
FADE = 0.35
MAX_SCENES, MAX_SECONDS = 10, 150.0
SCENE_MIN, SCENE_MAX = 3.0, 25.0
PAUSE = 0.7
DEFAULT_COLORS = ["#0F172A", "#2563EB", "#F59E0B", "#F8FAFC"]

# Six distinct code-driven visual grammars inspired by Vox explainers, Bang Motion kinetic typography,
# procedural hand-drawn whiteboard sketching, 3Blue1Brown mathematical visuals, and editorial print art.
VISUAL_GRAMMARS: Dict[str, str] = {
    "corporate_clean": (
        "Executive Keynote / BI style: sleek dark or light layered glass cards, crisp sans-serif typography, "
        "animated bar/line/ring charts, clean geometric badges, and calm authoritative easing (cubic-bezier(0.22, 1, 0.36, 1))."
    ),
    "editorial_vox": (
        "Vox Editorial Explainer style: warm off-white or muted slate paper/dot-grid backdrop (use subtle SVG <pattern> "
        "or feTurbulence paper texture), bold editorial serif headlines paired with crisp sans-serif kickers/labels, "
        "yellow/amber highlighter underline sweeps (animated rect scaleX), stacked cutout stat cards with soft drop shadows, "
        "and small uppercase source/topic tags."
    ),
    "kinetic_bang": (
        "Bang Motion Kinetic Typography style: high-energy full-bleed bold contrast, oversized display typography slamming or "
        "wiping in with spring overshoot (cubic-bezier(0.34, 1.56, 0.64, 1)), dynamic clip-path split-screen reveals, "
        "geometric accent shapes snapping on beat, and zero static slide-deck layouts."
    ),
    "whiteboard_sketch": (
        "Hand-Drawn Whiteboard / Sketchbook style: warm paper background with subtle grain, organic hand-drawn ink outlines "
        "using SVG <filter> (feTurbulence + feDisplacementMap scale='2.5'), progressive stroke-dashoffset drawing animations "
        "that sketch shapes and arrows live, diagonal <pattern> cross-hatching fills, and bold marker highlight strokes."
    ),
    "math_3b1b": (
        "3Blue1Brown Mathematical Visual style: deep slate/blackboard canvas (#0B1020), subtle faint coordinate grid lines, "
        "luminous cyan/gold/emerald vector curves, geometric transformations, and formulas revealed progressively via "
        "stroke-dashoffset draw-on and smooth scaling."
    ),
    "artistic_print": (
        "Editorial Poster / Risograph Art Motion style: expressive layered SVG gradients, halftone or paper grain via "
        "feTurbulence, bold foreground/background depth parallax, painterly organic silhouettes, and gallery-grade typography."
    ),
}
DEFAULT_GRAMMAR = "corporate_clean"

_SCRIPT = (
    "You write short explainer, KPI briefing, tutorial, and promotional films for businesses. From the brief, write the script as JSON only:\n"
    '{"title": str, "colors": [4 hex colours: background, main, accent, light], "music": "calm|upbeat|corporate|inspiring|'
    'serious|none", "scenes": [{"narration": what the voice says, "visual": what is seen and how it moves, "seconds": '
    'number, "sfx": [{"at": seconds into the scene, "kind": "whoosh|pop|chime|click|impact|rise"}]}]}\n'
    "Rules: write the narration in the brief's language, as someone speaking (1-2 crisp sentences a scene, ~12-20 words per 6s); "
    "open with a strong 3-second hook or headline verdict, end with a clear takeaway or call to action. Use only facts and numbers "
    "given in the brief: never invent a figure, customer or claim. Vary visual composition across scenes (e.g. hero title, big KPI card, "
    "animated bar/line/ring chart, step-by-step process flow, split comparison, icon grid, closing CTA) so no two consecutive scenes "
    "look identical. Each visual must be achievable as a clean flat vector illustration with motion; no photos, no real people's likeness. "
    "At most two sound effects per scene."
)
_SCENE = (
    "You animate studio-grade vector motion graphics for films. Draw ONE scene as one self-contained SVG, animated with CSS "
    "@keyframes in a <style> element.\n"
    "- ANTI-PPT RULE: Never make a static PowerPoint slide or plain centered bullet list, and never rely on a simple fade-in alone. "
    "Every scene must have at least TWO distinct kinetic moves: e.g. spring-overshoot scale-pop (cubic-bezier(0.34, 1.56, 0.64, 1)), "
    "masked clip-path wipe, SVG stroke-dashoffset draw-on, animated bar/ring chart growth, highlighter sweep, or subtle camera drift "
    "(scale 1.0 -> 1.03 on an outer layer).\n"
    "- Every moving part gets a class with: animation: name Ns cubic-bezier(0.22, 1, 0.36, 1) Ds both; transform-box: fill-box; "
    "transform-origin: center.\n"
    "- Beat-sync entrances across the exact scene duration given in the prompt (stagger key reveals over the first 70% of the scene, "
    "then hold cleanly with 1-2 subtle ambient loops via animation-iteration-count: infinite).\n"
    "- Full-bleed background with depth (gradients, subtle <pattern> grid/hatching, or feTurbulence paper grain when matching the grammar), "
    "generous margins, soft shadows, and the given 4-colour palette. Large legible type (44+ units for headlines, 28+ for labels); "
    "verify no words overlap or clip outside the canvas.\n"
    "- Keep the bottom 18% of the canvas free of text and key visuals: subtitles render there.\n"
    "- One text per place: never stack alternative words or cards in one spot to cycle through them. Show items side by "
    "side or one after another in different places, and give every card room so no shape covers words.\n"
    "- Everything that enters later starts hidden: its keyframes begin at opacity 0 and its animation uses fill-mode both.\n"
    "- Never position a moving group with a transform attribute AND animate its transform: put the position on an outer <g> "
    "and the animation on an inner <g>.\n"
    "- No scripts, no <animate> elements, no <image>, no <foreignObject>, nothing from outside. Valid XML. "
    "Answer with the SVG only, from <svg to </svg>."
)


# ── the film as data ──────────────────────────────────────────────────────────────────────

def _num(value: Any, lo: float, hi: float, default: float) -> float:
    try:
        return min(hi, max(lo, float(value)))
    except (TypeError, ValueError):
        return default


def _colors(raw: Any) -> List[str]:
    got = [c for c in (raw or []) if isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c)] if isinstance(raw, list) else []
    return (got + DEFAULT_COLORS[len(got):])[:4]


def clean_film(raw: Dict[str, Any]) -> Dict[str, Any]:
    """The film with sane values: at most MAX_SCENES scenes, known music and effects, only drawing in the pictures."""
    from src.modules.office_files.drawn_pictures import clean_svg

    scenes = []
    for s in (raw.get("scenes") or [])[:MAX_SCENES]:
        if not isinstance(s, dict):
            continue
        narration = re.sub(r"\s+", " ", str(s.get("narration") or "")).strip()[:600]
        visual = str(s.get("visual") or "").strip()[:800]
        if not narration and not visual and not s.get("svg"):
            continue
        sfx = [{"at": _num(e.get("at"), 0, SCENE_MAX, 0), "kind": e["kind"]} for e in (s.get("sfx") or [])[:4]
               if isinstance(e, dict) and e.get("kind") in FS.EFFECTS]
        scenes.append({"narration": narration, "visual": visual, "seconds": _num(s.get("seconds"), SCENE_MIN, SCENE_MAX, 6),
                       "svg": clean_svg(str(s["svg"])) if s.get("svg") else None, "sfx": sfx})
    if not scenes:
        raise VideoError("The film has no scenes.")
    music = raw.get("music")
    grammar = raw.get("grammar")
    return {"title": str(raw.get("title") or "Video").strip()[:120], "colors": _colors(raw.get("colors")),
            "orientation": raw.get("orientation") if raw.get("orientation") in SIZES else "landscape",
            "grammar": grammar if grammar in VISUAL_GRAMMARS else DEFAULT_GRAMMAR,
            "music": music if music in FS.MOODS else "none", "score": FS.clean_score(raw.get("score")),
            "voice": bool(raw.get("voice", True)), "subtitles": bool(raw.get("subtitles", True)),
            "srt": str(raw["srt"])[:40_000] if raw.get("srt") else None, "scenes": scenes}


class AiUnavailable(VideoError):
    """The AI model didn't answer (no credit, an outage): said plainly, never papered over with empty scenes."""


def _json(text: str) -> Optional[Dict[str, Any]]:
    match = re.search(r"\{[\s\S]*\}", text or "")
    try:
        out = json.loads(match.group(0)) if match else None
    except ValueError:
        return None
    return out if isinstance(out, dict) else None


async def _ask(system: str, user: str, *, max_tokens: int, temperature: float, node: str) -> str:
    try:
        from src.modules.ai.services.litellm_service import get_litellm_service
    except Exception as exc:  # noqa: BLE001 - Community: no AI model here
        raise VideoError("Making a video from a description needs an AI model.") from exc
    res = await get_litellm_service().generate_completion(
        messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
        max_tokens=max_tokens, temperature=temperature, node_name=node, timeout=180, reasoning_effort="low")
    if isinstance(res, dict) and res.get("success", True) and str(res.get("content") or "").strip():
        return str(res["content"])
    raise AiUnavailable(str((res or {}).get("error") or "the AI model gave no answer")[:200] if isinstance(res, dict)
                        else "the AI model gave no answer")


async def write_script(brief: str, *, seconds: float, orientation: str, colors: Optional[List[str]] = None,
                       grammar: str = DEFAULT_GRAMMAR) -> Dict[str, Any]:
    scenes = max(2, min(MAX_SCENES, round(seconds / 7)))
    style_desc = VISUAL_GRAMMARS.get(grammar, VISUAL_GRAMMARS[DEFAULT_GRAMMAR])
    user = (f"Brief:\n{brief.strip()[:6000]}\n\nLength: about {int(seconds)} seconds, {scenes} scenes. "
            f"About 2.3 words a second. Screen: {orientation}.\nVisual grammar: {grammar} — {style_desc}")
    if colors:
        user += f"\nUse these colours: {', '.join(colors)}."
    for _ in range(2):
        got = _json(await _ask(_SCRIPT, user, max_tokens=3000, temperature=0.5, node="film_script"))
        if got and isinstance(got.get("scenes"), list) and got["scenes"]:
            return clean_film({**got, "orientation": orientation, "grammar": grammar,
                               **({"colors": colors} if colors else {}), "svg": None})
    raise VideoError("The script couldn't be written. Try again, or say more about what the video should tell.")


def title_card(film: Dict[str, Any], text: str) -> str:
    """A plain scene for when a drawing can't be made: the words, large, on the film's background."""
    from xml.sax.saxutils import escape

    w, h = SIZES[film["orientation"]]
    bg, main, accent, light = film["colors"]
    lines, line = [], ""
    for word in text.split()[:24]:
        if len(line) + len(word) > (30 if w >= h else 16) and line:
            lines.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    lines = (lines + [line])[:4]
    spans = "".join(f'<tspan x="{w / 2}" dy="{0 if i == 0 else 66}">{escape(x)}</tspan>' for i, x in enumerate(lines))
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}"><style>@keyframes in{{from{{opacity:0;transform:'
            f'translateY(24px)}}to{{opacity:1;transform:none}}}}.t{{animation:in .8s ease-out both}}</style>'
            f'<rect width="{w}" height="{h}" fill="{bg}"/><circle cx="{w}" cy="0" r="{h * .45}" fill="{main}" opacity=".35"/>'
            f'<rect x="{w / 2 - 40}" y="{h * .28}" width="80" height="8" rx="4" fill="{accent}"/>'
            f'<text class="t" x="{w / 2}" y="{h * .42}" text-anchor="middle" font-family="sans-serif" font-size="52" '
            f'font-weight="700" fill="{light}">{spans}</text></svg>')


async def draw_scene(film: Dict[str, Any], index: int, faults: Optional[List[str]] = None) -> str:
    from src.modules.office_files.drawn_pictures import clean_svg

    scene = film["scenes"][index]
    w, h = SIZES[film["orientation"]]
    bg, main, accent, light = film["colors"]
    grammar = film.get("grammar") or DEFAULT_GRAMMAR
    style_desc = VISUAL_GRAMMARS.get(grammar, VISUAL_GRAMMARS[DEFAULT_GRAMMAR])
    user = (f'Film: "{film["title"]}", scene {index + 1} of {len(film["scenes"])}, exact duration {scene["seconds"]:.1f} seconds.\n'
            f'Visual grammar ({grammar}): {style_desc}\n'
            f'The voice says: "{scene["narration"]}"\nShow: {scene["visual"] or scene["narration"]}\n'
            f'Canvas: viewBox="0 0 {w} {h}". Colours: background {bg}, main {main}, accent {accent}, light {light}. '
            "All scenes of the film share this art direction.")
    if faults:
        user += ("\nThe last drawing of this scene had these faults when played; draw it again without them:\n- "
                 + "\n- ".join(faults[:8]))
    for attempt in range(2):
        try:
            svg = clean_svg(await _ask(_SCENE, user, max_tokens=7000, temperature=0.4, node="film_scene"))
        except AiUnavailable:
            if attempt:
                raise
            await asyncio.sleep(3)  # a provider that counts requests in flight against the credit left
            continue
        if svg and "keyframes" in svg:
            return svg
    logger.info("Film scene %d fell back to a title card", index + 1)
    return title_card(film, scene["narration"] or scene["visual"])


async def draw_missing(film: Dict[str, Any]) -> None:
    gate = asyncio.Semaphore(max(1, int(os.getenv("AISER_FILM_DRAW_AT_ONCE", "2") or 2)))
    missing = [i for i, s in enumerate(film["scenes"]) if not s.get("svg")]
    failed: List[str] = []

    async def one(i: int) -> None:
        async with gate:
            try:
                film["scenes"][i]["svg"] = await draw_scene(film, i)
            except AiUnavailable as exc:
                failed.append(str(exc))

    await asyncio.gather(*(one(i) for i in missing))
    if failed and len(failed) * 2 >= len(missing):
        raise AiUnavailable(f"The scenes couldn't be drawn: {failed[0]}")
    drawn = [i for i in missing if film["scenes"][i].get("svg")]
    faults = await inspect(film, drawn)

    async def again(i: int) -> None:
        async with gate:
            try:
                svg = await draw_scene(film, i, faults[i])
            except AiUnavailable:
                return
            second = (await inspect({**film, "scenes": [{**film["scenes"][i], "svg": svg}]}, [0])).get(0, [])
            if len(second) < len(faults[i]):  # the redrawing is kept only when it plays better
                film["scenes"][i]["svg"] = svg

    await asyncio.gather(*(again(i) for i in faults))
    for scene in film["scenes"]:  # one scene short: its words on a plain card, the rest as drawn
        scene["svg"] = scene.get("svg") or title_card(film, scene["narration"] or scene["visual"])


# ── words on screen ───────────────────────────────────────────────────────────────────────

def split_cues(text: str, limit: int = 64) -> List[str]:
    """Narration as subtitle-sized pieces: at sentence ends, then at spaces, then (scripts without spaces) by length."""
    out: List[str] = []
    for sentence in re.findall(r"[^.!?។。！？]+[.!?។。！？]*\s*", text) or [text]:
        sentence = sentence.strip()
        while len(sentence) > limit:
            even = -(-len(sentence) // -(-len(sentence) // limit))  # pieces of about the same length: no lone last word
            end = min(limit, even + 8)
            cut = sentence.rfind(" ", 0, end + 1)
            cut = cut if cut > limit // 3 else min(limit, even)
            out.append(sentence[:cut].strip())
            sentence = sentence[cut:].strip()
        if sentence:
            out.append(sentence)
    return out


def _stamp(sec: float) -> str:
    ms = int(round(max(0.0, sec) * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def parse_srt(srt: str) -> List[Tuple[float, float, str]]:
    """[(start, end, words)] from subtitles a person may have edited; blocks that make no sense are skipped."""
    out = []
    for block in re.split(r"\n\s*\n", (srt or "").replace("\r", "")):
        match = re.search(r"(\d+):(\d+):(\d+)[,.](\d+)\s*-->\s*(\d+):(\d+):(\d+)[,.](\d+)[^\n]*\n([\s\S]+)", block)
        if match:
            g = match.groups()
            at = [int(g[k]) * 3600 + int(g[k + 1]) * 60 + int(g[k + 2]) + float(f"0.{g[k + 3]}") for k in (0, 4)]
            words = re.sub(r"<[^>]+>", "", g[8]).strip()
            if words and at[1] > at[0]:
                out.append((at[0], at[1], words))
    return out


def unreadable(text: str, seconds: float) -> bool:
    """The voice took far longer than the words need: it spelled out a script it doesn't know."""
    return seconds > 2 + 3 * len(text) / 15


def make_srt(film: Dict[str, Any], starts: List[float], spoken: List[float]) -> str:
    out, n = [], 0
    for scene, start, said in zip(film["scenes"], starts, spoken):
        cues = split_cues(scene["narration"])
        letters = sum(len(c) for c in cues) or 1
        at = start
        for cue in cues:
            length = said * len(cue) / letters
            n += 1
            out.append(f"{n}\n{_stamp(at)} --> {_stamp(at + length)}\n{cue}\n")
            at += length
    return "\n".join(out)


# ── making the film ───────────────────────────────────────────────────────────────────────

async def _voice(ffmpeg: str, text: str, work: str, i: int):
    """The words read aloud as samples; None when there's no voice."""
    import numpy as np

    try:
        from src.modules.ai.services.speech import try_speak  # type: ignore
    except Exception:  # noqa: BLE001
        return None
    got = await try_speak(text)
    if not got:
        return None
    path = os.path.join(work, f"v{i}.{'mp3' if got[1] == 'audio/mpeg' else 'wav'}")
    with open(path, "wb") as fh:
        fh.write(got[0])
    proc = await asyncio.create_subprocess_exec(ffmpeg, "-loglevel", "error", "-i", path, "-f", "f32le", "-ac", "1", "-ar",
                                                str(FS.RATE), "-", stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)
    out, _ = await proc.communicate()
    return np.frombuffer(out, dtype="<f4").astype("float64") if proc.returncode == 0 and out else None


_SEEK = """([t, o, words]) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; }
 document.getElementById('art').style.opacity = o;
 const w = document.getElementById('words'); w.firstChild.textContent = words; w.style.display = words ? 'block' : 'none'; }"""
_LAST = """() => Math.max(0, ...document.getAnimations().map(a => { const e = a.effect.getComputedTiming().endTime;
 return typeof e === 'number' ? e : Infinity; }).map(x => Number.isFinite(x) ? x : 1e9))"""


def _page(film: Dict[str, Any], svg: str) -> str:
    """The page a scene is played on, with the subtitle box (empty until words are set)."""
    w, h = SIZES[film["orientation"]]
    size = round(min(w, h) * 0.042)
    return (f"<!doctype html><html><body style='margin:0;overflow:hidden;background:{film['colors'][0]}'>"
            f"<div id='art' style='width:{w}px;height:{h}px'>{svg}</div>"
            # The subtitles: the browser shapes every script (Khmer, Thai, Arabic…) as a page would.
            "<div id='words' style='display:none;position:fixed;left:6%;right:6%;bottom:5%;text-align:center'><span "
            f"style='font:600 {size}px/1.5 sans-serif,\"Khmer OS Battambang\";"
            "color:#fff;background:rgba(0,0,0,.66);padding:.2em .6em;border-radius:.3em;white-space:pre-line;"
            "-webkit-box-decoration-break:clone;box-decoration-break:clone'></span></div>"
            # Whatever enters later stays as its first keyframe until it starts (not shown as written, stacked on
            # whatever is in that place), and stays as its last once done.
            f"<style>#art svg{{width:{w}px;height:{h}px;display:block}}#art svg *{{animation-fill-mode:both!important}}"
            "</style></body></html>")


# Words as they are seen at one moment: overlapping words, words covered by a shape, words cut off at the edge, and
# words where the subtitles go. Only what can be seen counts (opacity along the way up, display, visibility).
_LOOK = r"""([t, subtitleTop]) => {
 for (const a of document.getAnimations()) { a.pause(); a.currentTime = t; }
 const svg = document.querySelector('#art svg'); if (!svg) return [];
 const W = innerWidth, H = innerHeight;
 const seen = el => { let o = 1; for (let e = el; e && e !== svg.parentNode; e = e.parentElement) {
   const c = getComputedStyle(e); if (c.display === 'none' || c.visibility === 'hidden') return 0;
   o *= parseFloat(c.opacity); } return o; };
 const solid = el => { const c = getComputedStyle(el); if (c.fill === 'none' && c.stroke === 'none') return 0;
   return seen(el) * parseFloat(c.fillOpacity || 1); };
 const say = el => (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
 const texts = [...svg.querySelectorAll('text')].map(el => ({el, o: seen(el), r: el.getBoundingClientRect(), s: say(el)}))
   .filter(x => x.o > 0.25 && x.s && x.r.width > 2 && x.r.height > 2);
 const out = [];
 for (let i = 0; i < texts.length; i++) for (let j = i + 1; j < texts.length; j++) {
   const a = texts[i].r, b = texts[j].r;
   const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left), iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
   if (ix > 0 && iy > 0 && ix * iy > 0.2 * Math.min(a.width * a.height, b.width * b.height))
     out.push(['overlap', texts[i].s, texts[j].s]);
 }
 for (const x of texts) {
   const r = x.r;
   if (r.left < -2 || r.top < -2 || r.right > W + 2 || r.bottom > H + 2) { out.push(['edge', x.s]); continue; }
   if (r.bottom > subtitleTop + 4 && r.top < H) out.push(['subtitles', x.s]);
   let covered = 0;
   for (let k = 1; k <= 5; k++) {
     const stack = document.elementsFromPoint(r.left + r.width * k / 6, r.top + r.height / 2);
     const at = stack.findIndex(e => e === x.el || x.el.contains(e));
     const above = (at < 0 ? stack : stack.slice(0, at)).filter(e => svg.contains(e) && e !== svg && !e.contains(x.el)
       && !x.el.contains(e) && e.tagName !== 'text' && e.tagName !== 'tspan' && solid(e) > 0.6);
     if (above.length) covered++;
   }
   if (covered >= 2) out.push(['covered', x.s]);
 }
 return out;
}"""
_FAULT_WORDS = {
    "overlap": 'the words "{0}" and "{1}" are drawn on top of each other',
    "edge": 'the words "{0}" run past the edge of the canvas',
    "subtitles": 'the words "{0}" are in the bottom 18% where the subtitles go',
    "covered": 'a shape covers the words "{0}"',
}


def describe(found: List[List[str]], at: float) -> List[str]:
    return [_FAULT_WORDS[f[0]].format(*f[1:]) + f" (at {at:.1f} s)" for f in found if f and f[0] in _FAULT_WORDS]


async def inspect(film: Dict[str, Any], indexes: List[int]) -> Dict[int, List[str]]:
    """{scene index: faults} for the scenes that play badly, each looked at at several moments. Empty when the
    scenes can't be played here (no browser): a film is never held up by its check."""
    if not indexes:
        return {}
    try:
        from playwright.async_api import async_playwright  # type: ignore

        from src.modules.exports.playwright_export_service import browser_slot
        from src.shared.browser import guard, launch_chromium
    except Exception:  # noqa: BLE001
        return {}
    w, h = SIZES[film["orientation"]]
    out: Dict[int, List[str]] = {}
    try:
        async with browser_slot(), async_playwright() as pw:
            browser = await launch_chromium(pw)
            try:
                page = await browser.new_page(viewport={"width": w, "height": h})
                await guard(page)
                for i in indexes:
                    scene = film["scenes"][i]
                    await page.set_content(_page(film, scene["svg"]))
                    length = float(scene.get("seconds") or 6)
                    faults: List[str] = []
                    for share in (0.3, 0.55, 0.8, 0.97):
                        for f in describe(await page.evaluate(_LOOK, [length * share * 1000, h * 0.82]), length * share):
                            key = f.rsplit(" (at", 1)[0]
                            if not any(x.startswith(key) for x in faults):
                                faults.append(f)
                    if faults:
                        out[i] = faults
            finally:
                await browser.close()
    except Exception as exc:  # noqa: BLE001
        logger.info("Film scenes not checked: %s", exc)
        return {}
    return out


async def _photograph(film: Dict[str, Any], lengths: List[float], sink, cues: List[Tuple[float, float, str]] = ()) -> None:
    """Every frame of every scene, in order, as JPEGs handed to ``sink``."""
    from playwright.async_api import async_playwright  # type: ignore

    from src.modules.exports.playwright_export_service import browser_slot
    from src.shared.browser import guard, launch_chromium

    w, h = SIZES[film["orientation"]]
    async with browser_slot(), async_playwright() as pw:
        browser = await launch_chromium(pw)
        try:
            page = await browser.new_page(viewport={"width": w, "height": h})
            await guard(page)
            start = 0.0
            for scene, length in zip(film["scenes"], lengths):
                await page.set_content(_page(film, scene["svg"]))
                last_move = float(await page.evaluate(_LAST)) / 1000
                still: Optional[bytes] = None
                still_words = ""
                for k in range(round(length * FPS)):
                    t = k / FPS
                    opacity = min(1.0, t / FADE, max(0.0, (length - t) / FADE))
                    words = next((c[2] for c in cues if c[0] <= start + t < c[1]), "")
                    if opacity >= 1 and t > last_move and still and words == still_words:
                        await sink(still)  # nothing moves any more
                        continue
                    await page.evaluate(_SEEK, [t * 1000, round(opacity, 3), words])
                    shot = await page.screenshot(type="jpeg", quality=88)
                    if opacity >= 1 and t > last_move:
                        still, still_words = shot, words
                    await sink(shot)
                start += length
        finally:
            await browser.close()


async def render(film: Dict[str, Any]) -> Tuple[bytes, str, Dict[str, Any]]:
    """(MP4, its subtitles as SRT, {"seconds", "voice"}). Raises VideoError."""
    ffmpeg = ffmpeg_path()
    if not ffmpeg:
        raise VideoError("Video export needs ffmpeg on the server, and it isn't installed here.")
    work = tempfile.mkdtemp(prefix="film-")
    try:
        # Audio-first master clock: synthesize and measure voiceovers BEFORE drawing scenes so every
        # scene's SVG keyframes choreograph to its exact spoken duration.
        voices = [await _voice(ffmpeg, s["narration"], work, i) if film["voice"] and s["narration"] else None
                  for i, s in enumerate(film["scenes"])]
        unread = [v is not None and unreadable(s["narration"], len(v) / FS.RATE) for s, v in zip(film["scenes"], voices)]
        voices = [None if bad else v for v, bad in zip(voices, unread)]
        said = [len(v) / FS.RATE if v is not None else 0.0 for v in voices]
        lengths = []
        for scene, spoken in zip(film["scenes"], said):
            reading = len(scene["narration"]) / 15 if scene["narration"] else 0  # silent: time to read it
            exact = round(min(SCENE_MAX, max(scene["seconds"] if not spoken else SCENE_MIN, (spoken or reading) + PAUSE)) * FPS) / FPS
            lengths.append(exact)
            scene["seconds"] = exact
        starts = [sum(lengths[:i]) for i in range(len(lengths))]
        total = sum(lengths)
        if total > MAX_SECONDS:
            raise VideoError(f"The video would be {total:.0f} seconds; keep it under {MAX_SECONDS:.0f}. Use fewer or shorter scenes.")
        await draw_missing(film)
        srt = film["srt"] or make_srt(film, [s + 0.25 for s in starts], [v or (n - PAUSE) for v, n in zip(said, lengths)])
        score = film["score"] or FS.mood_score(film["music"])
        music = await asyncio.to_thread(FS.play, score, total) if score else None
        effects = [(start + e["at"], e["kind"]) for scene, start in zip(film["scenes"], starts) for e in scene["sfx"]]
        sound = await asyncio.to_thread(FS.mix, total, voices=[(s + 0.25, v) for s, v in zip(starts, voices) if v is not None],
                                        music=music, effects=effects)
        with open(os.path.join(work, "sound.wav"), "wb") as fh:
            fh.write(sound)
        args = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "image2pipe", "-c:v", "mjpeg", "-framerate", str(FPS),
                "-i", "-", "-i", "sound.wav"]
        args += ["-vf", "format=yuv420p"]
        args += ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-c:a", "aac", "-b:a", "160k", "-shortest",
                 "-movflags", "+faststart", "film.mp4"]
        proc = await asyncio.create_subprocess_exec(*args, cwd=work, stdin=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE)

        async def sink(frame: bytes) -> None:
            proc.stdin.write(frame)
            await proc.stdin.drain()

        try:
            await _photograph(film, lengths, sink, parse_srt(srt) if film["subtitles"] else [])
            proc.stdin.close()
            err = await proc.stderr.read()
            code = await proc.wait()
        except (BrokenPipeError, ConnectionResetError):
            err, code = await proc.stderr.read(), await proc.wait()
        finally:
            if proc.returncode is None:
                proc.kill()
                await proc.wait()
        if code != 0:
            raise VideoError(f"The video couldn't be put together: {err.decode(errors='replace')[-300:]}")
        with open(os.path.join(work, "film.mp4"), "rb") as fh:
            return fh.read(), srt, {"seconds": round(total, 1), "voice": any(v is not None for v in voices),
                                        "unread": any(unread)}
    finally:
        shutil.rmtree(work, ignore_errors=True)


def change(film: Dict[str, Any], edits: Dict[str, Any]) -> Dict[str, Any]:
    """The film with ``edits`` made: whole-film settings, and scenes by number (1 is the first)."""
    out = {**film, "scenes": [dict(s) for s in film["scenes"]]}
    for k in ("title", "grammar", "music", "score", "voice", "subtitles", "srt"):
        if k in edits:
            out[k] = edits[k]
    if edits.get("grammar") and edits["grammar"] != film.get("grammar"):
        for scene in out["scenes"]:
            scene["svg"] = None  # visual grammar changed: redraw all scenes in the new aesthetic
    if edits.get("music") and "score" not in edits:
        out["score"] = None  # a chosen mood replaces written-out music
    gone = set()
    for e in edits.get("scenes") or []:
        if not isinstance(e, dict):
            continue
        new = {k: e[k] for k in ("narration", "visual", "seconds", "sfx", "svg") if k in e}
        try:
            n = int(e.get("number") or 0)
        except (TypeError, ValueError):
            n = 0
        if n == 0:
            out["scenes"].append(new)
        elif n < 1 or n > len(film["scenes"]):
            raise VideoError(f"There is no scene {n}; the video has {len(film['scenes'])}.")
        elif e.get("delete"):
            gone.add(n - 1)
        else:
            scene = out["scenes"][n - 1]
            if "visual" in new and "svg" not in new:
                scene["svg"] = None  # seen differently: drawn again
            scene.update(new)
        if "srt" not in edits and ("narration" in new or e.get("delete") or n == 0 or "seconds" in new):
            out["srt"] = None  # the words or the timing changed: the subtitles are made again
    out["scenes"] = [s for i, s in enumerate(out["scenes"]) if i not in gone]
    return clean_film(out)

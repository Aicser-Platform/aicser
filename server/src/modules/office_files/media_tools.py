"""Pictures and videos as tools, for the Agent and for Ask (same handlers; Ask's skills wrap them).

- ``make_picture``: an illustration, icon, infographic or diagram drawn by Aicser (always available), or a
  photo-like picture from the organization's image model when picture making is on (Settings › AI › Pictures).
- ``make_video``: a presentation as a narrated video (exports/deck_video.py).
- ``make_animated_video`` / ``edit_video``: a film from a description (exports/film.py), and changes to it.

Both are saved to Drive (kept as made: no OCR, no transcription) and come back as a picture to show or a file to
open.
"""

from __future__ import annotations

import base64
import logging
import re
from typing import Any, Dict, Optional

from src.core.tool_registry import ToolCaller, ToolError, ToolSpec, ToolTier, get_tool_registry

logger = logging.getLogger(__name__)

STYLES = ("auto", "draw", "image", "diagram")
ORIENTATIONS = ("landscape", "portrait", "square")


async def _save(caller: ToolCaller, content: bytes, name: str, mime: str) -> Dict[str, Any]:
    from src.modules.files.pipeline import save_upload

    f, _ = await save_upload(content, name, mime, user_id=str(caller.user_id), organization_id=caller.organization_id,
                             project_id=caller.project_id, kind="other", may_load_data=False)
    return {"file_id": str(f.id), "name": f.name, "url": f"/api/files/{f.id}/download?inline=true",
            "download_url": f"/api/files/{f.id}/download"}


def _slug(text: str, ext: str) -> str:
    words = re.sub(r"[^\w\s-]", "", text or "").strip().split()[:8]
    return ("-".join(words) or "picture")[:60] + f".{ext}"


async def _picture_on(caller: ToolCaller) -> bool:
    try:
        from src.enterprise.modules.office_media.pictures import image_setting

        return bool((await image_setting(caller.organization_id))["enabled"])
    except Exception:  # noqa: BLE001 - Community: drawn only
        return False


async def make_picture(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    from src.modules.office_files import picture_sources as P

    what = str(args.get("what") or args.get("prompt") or "").strip()
    if not what:
        raise ToolError("Say what the picture shows (or, for a diagram, give its Mermaid source).")
    style = str(args.get("style") or "auto")
    style = style if style in STYLES else "auto"
    orientation = str(args.get("orientation") or "landscape")
    orientation = orientation if orientation in ORIENTATIONS else "landscape"
    if style == "auto":
        style = "image" if await _picture_on(caller) else "draw"
    want = {"diagram": {"diagram": what}, "image": {"generate": what}}.get(style, {"draw": what})
    got = await P.resolve_one(caller, want, orientation)
    if not got or not str(got.get("src") or "").startswith("data:image/"):
        raise ToolError("The picture couldn't be made. Try a simpler description" +
                        (", or check the Mermaid source." if style == "diagram" else "."))
    head, data = got["src"].split(",", 1)
    mime = head[5:].split(";")[0]
    saved = await _save(caller, base64.b64decode(data), _slug(str(args.get("title") or what), mime.split("/")[-1].replace("jpeg", "jpg")), mime)
    title = str(args.get("title") or what)[:80]
    return {"status": "ok", "prompt": what, "title": title, "made_by": got.get("credit") or style,
            "images": [{"url": saved["url"]}], **saved,
            "message": f"![{title}]({saved['url']})"}


async def _find_deck(caller: ToolCaller, hint: str) -> Optional[str]:
    """The presentation a request means: one whose title is in it, else the person's most recent one."""
    from sqlalchemy import text

    from src.db.session import async_session

    async with async_session() as db:
        rows = (await db.execute(text("""
            SELECT id::text, title FROM office_files WHERE kind = 'presentation' AND NOT coalesce(is_deleted, false)
              AND user_id = CAST(:u AS uuid) ORDER BY updated_at DESC LIMIT 50"""), {"u": str(caller.user_id)})).all()
    low = (hint or "").casefold()
    named = [r[0] for r in rows if r[1] and r[1].casefold() in low]
    return named[0] if named else (rows[0][0] if rows else None)


async def make_video(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    from src.db.session import async_session
    from src.modules.exports import deck_video as DV
    from src.modules.office_files.agent_tools import _load

    file_id = str(args.get("file_id") or "").strip() or await _find_deck(caller, str(args.get("request") or ""))
    if not file_id:
        raise ToolError("Which presentation? Give its file_id (or make one first).")
    async with async_session() as db:
        f, _ = await _load(db, caller, file_id, kind="presentation", write=False)
        body, title = dict(f.body or {}), f.title
    try:
        mp4 = await DV.make(body, voice=bool(args.get("voice", True)), seconds=float(args.get("seconds_per_slide") or 6))
    except DV.VideoError as exc:
        raise ToolError(str(exc)) from exc
    saved = await _save(caller, mp4, _slug(title or "presentation", "mp4"), "video/mp4")
    return {"title": f"{title} (video)", "filename": saved["name"], "format": "mp4", **saved,
            "message": f"[{title} as a video]({saved['download_url']})"}



async def _keep_film(caller: ToolCaller, film: Dict[str, Any], mp4: bytes, srt: str, about: Dict[str, Any]) -> Dict[str, Any]:
    from uuid import UUID

    from src.modules.files.pipeline import _update

    saved = await _save(caller, mp4, _slug(film["title"], "mp4"), "video/mp4")
    subs = await _save(caller, srt.encode("utf-8"), _slug(film["title"], "srt"), "application/x-subrip") if srt.strip() else None
    await _update(UUID(saved["file_id"]), detail={"film": film})  # what edit_video changes
    notes = [f"{about['seconds']:.0f} seconds"]
    if film["voice"] and not about["voice"]:
        notes.append("without a voice: the voice on this server can't read this language" if about.get("unread")
                     else "without a voice: reading aloud isn't available on this server")
    elif about.get("unread"):
        notes.append("some scenes are silent: the voice can't read their language")
    link = f"[{film['title']}]({saved['download_url']})"
    return {"title": film["title"], "filename": saved["name"], "format": "mp4", **saved, **about,
            **({"subtitles_file_id": subs["file_id"], "subtitles_url": subs["download_url"]} if subs else {}),
            "scenes": [{"number": i + 1, "narration": x["narration"], "visual": x["visual"], "seconds": x["seconds"]}
                       for i, x in enumerate(film["scenes"])],
            "music": film["music"],
            "message": f"{link} ({', '.join(notes)})" + (f" · [subtitles]({subs['download_url']})" if subs else "")}


async def make_animated_video(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    from src.modules.exports import film as F

    brief = str(args.get("brief") or "").strip()
    if not brief and not args.get("scenes"):
        raise ToolError("Say what the video is about.")
    orientation = args.get("orientation") if args.get("orientation") in ORIENTATIONS else "landscape"
    grammar = str(args.get("grammar") or F.DEFAULT_GRAMMAR)
    if grammar not in F.VISUAL_GRAMMARS:
        grammar = F.DEFAULT_GRAMMAR
    seconds = max(10.0, min(float(args.get("seconds") or 40), 120.0))
    try:
        if args.get("scenes"):
            film = F.clean_film({**args, "title": args.get("title") or brief[:80], "orientation": orientation,
                                 "grammar": grammar, "music": args.get("music") or "corporate"})
        else:
            film = await F.write_script(brief, seconds=seconds, orientation=orientation,
                                        colors=args.get("colors"), grammar=grammar)
            for k in ("music", "score", "voice", "subtitles"):
                if k in args:
                    film[k] = args[k]
            film = F.clean_film(film)
        mp4, srt, about = await F.render(film)
    except F.VideoError as exc:
        raise ToolError(str(exc)) from exc
    return await _keep_film(caller, film, mp4, srt, about)


async def edit_video(caller: ToolCaller, args: Dict[str, Any]) -> Dict[str, Any]:
    from fastapi import HTTPException

    from src.db.session import async_session
    from src.modules.exports import film as F
    from src.modules.files.router import _load_file

    try:
        async with async_session() as db:
            f = await _load_file(db, str(args.get("file_id") or ""), caller)
            kept = (f.detail or {}).get("film")
    except (HTTPException, ValueError) as exc:
        raise ToolError("That video isn't in this project.") from exc
    if not kept:
        raise ToolError("Only videos made with make_animated_video can be edited. For a presentation's video, edit the slides "
                        "and make it again.")
    try:
        film = F.change(kept, args)
        mp4, srt, about = await F.render(film)
    except F.VideoError as exc:
        raise ToolError(str(exc)) from exc
    return await _keep_film(caller, film, mp4, srt, about)


_SCENE_FIELDS = {
    "narration": {"type": "string", "description": "What the voice says (also the subtitles)."},
    "visual": {"type": "string", "description": "What is seen and how it moves."},
    "seconds": {"type": "number", "description": "How long, when there's no voice."},
    "sfx": {"type": "array", "items": {"type": "object", "properties": {
        "at": {"type": "number", "description": "Seconds into the scene."},
        "kind": {"type": "string", "enum": ["whoosh", "pop", "chime", "click", "impact", "rise"]}}}},
}
_FILM_FIELDS = {
    "grammar": {"type": "string",
                "enum": ["corporate_clean", "editorial_vox", "kinetic_bang", "whiteboard_sketch", "math_3b1b", "artistic_print"],
                "description": "Visual motion grammar: corporate_clean (executive KPI/keynote), editorial_vox (Vox-style paper/cutout explainer), "
                               "kinetic_bang (high-energy kinetic typography), whiteboard_sketch (hand-drawn ink & hatching), "
                               "math_3b1b (3Blue1Brown blackboard math/curves), artistic_print (risograph/poster art motion)."},
    "music": {"type": "string", "enum": ["calm", "upbeat", "corporate", "inspiring", "serious", "none"]},
    "score": {"type": "object", "description": "Music written as notes instead of a mood: {tempo, loop_beats, tracks: "
              "[{instrument: piano|pad|bass|pluck|drum, notes: [[beat, length, midi, loudness 0-1], …]}]}."},
    "voice": {"type": "boolean"}, "subtitles": {"type": "boolean", "description": "Words drawn on the picture."},
}


def _film_credits(args: Dict[str, Any]) -> float:
    """One AI answer per scene drawn (the script with the first)."""
    if args.get("scenes"):
        return float(min(10, max(1, len([s for s in args["scenes"] if isinstance(s, dict)
                                          and (s.get("visual") or not s.get("number"))]))))
    if args.get("file_id"):
        return 1.0
    try:
        return float(max(2, min(10, round(max(10.0, min(float(args.get("seconds") or 40), 120.0)) / 7))))
    except (TypeError, ValueError):
        return 6.0


TOOLS = [
    ToolSpec(
        name="make_picture", handler=make_picture, tier=ToolTier.WORKSPACE, sku="analyze", core=False, timeout_s=240,
        description="Make a picture and save it to Drive: an illustration, icon, infographic or scene drawn by Aicser "
                    "(style draw, always available), a diagram from Mermaid source (style diagram: flowchart, sequence, "
                    "timeline, mind map), or a photo-like picture from the organization's image model (style image, when "
                    "picture making is on). style auto picks image when it is on, else draw. Shown in the answer.",
        input_schema={"type": "object", "properties": {
            "what": {"type": "string", "description": "What the picture shows, in detail; for a diagram, its Mermaid source."},
            "style": {"type": "string", "enum": list(STYLES)},
            "orientation": {"type": "string", "enum": list(ORIENTATIONS)},
            "title": {"type": "string"}}, "required": ["what"]},
    ),
    ToolSpec(
        name="make_video", handler=make_video, tier=ToolTier.WORKSPACE, sku="analyze", core=False, timeout_s=900,
        description="Turn a presentation into a narrated MP4 video saved to Drive: each slide as drawn, read aloud from "
                    "its speaker notes (voice true), with fades between slides. Write speaker notes first when the "
                    "slides should be narrated. No video model is used.",
        input_schema={"type": "object", "properties": {
            "file_id": {"type": "string", "description": "The presentation's file_id."},
            "voice": {"type": "boolean", "description": "Read each slide's speaker notes aloud (default true)."},
            "seconds_per_slide": {"type": "number", "description": "How long a slide without notes stays (default 6)."}},
            "required": ["file_id"]},
    ),
    ToolSpec(
        name="make_animated_video", handler=make_animated_video, tier=ToolTier.WORKSPACE, sku="analyze", core=False,
        timeout_s=1500, credit_cost=_film_credits,
        description="Make a short animated video (MP4) from a description: script, drawn scenes that move, a voice-over, "
                    "subtitles, background music and sound effects, saved to Drive. Put every fact and number it should use "
                    "in the brief (look them up first); it invents none. Give scenes yourself to control each one. Takes a "
                    "few minutes. To turn existing slides into a video use make_video.",
        input_schema={"type": "object", "properties": {
            "brief": {"type": "string", "description": "What the video should tell, for whom, with its facts and language."},
            "title": {"type": "string"}, "seconds": {"type": "number", "description": "About how long, 10 to 120 (default 40)."},
            "orientation": {"type": "string", "enum": list(ORIENTATIONS)},
            "colors": {"type": "array", "items": {"type": "string"}, "description": "Four hex colours: background, main, accent, light."},
            "scenes": {"type": "array", "items": {"type": "object", "properties": _SCENE_FIELDS}}, **_FILM_FIELDS},
            "required": ["brief"]},
    ),
    ToolSpec(
        name="edit_video", handler=edit_video, tier=ToolTier.WORKSPACE, sku="analyze", core=False, timeout_s=1500,
        credit_cost=_film_credits,
        description="Change a video made with make_animated_video and make it again as a new file (the first stays): a scene's "
                    "words, picture, length or effects, the music, the voice, the subtitles. Unchanged scenes keep their picture.",
        input_schema={"type": "object", "properties": {
            "file_id": {"type": "string", "description": "The video's file_id."}, "title": {"type": "string"},
            "scenes": {"type": "array", "items": {"type": "object", "properties": {
                "number": {"type": "integer", "description": "Which scene, 1 is the first; leave out to add one at the end."},
                "delete": {"type": "boolean"}, **_SCENE_FIELDS}}},
            "srt": {"type": "string", "description": "Edited subtitles, the whole SRT text."}, **_FILM_FIELDS},
            "required": ["file_id"]},
    ),
]


def register() -> None:
    from src.modules.office_files import universal_output_tools

    registry = get_tool_registry()
    for spec in TOOLS:
        registry.register(ToolSpec(**{**spec.__dict__, "source": "office_files.media_tools"}))
    universal_output_tools.register()


register()

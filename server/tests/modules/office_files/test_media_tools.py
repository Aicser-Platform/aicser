"""Pictures and videos as tools: the right kind of picture is asked for, saved to Drive and shown; a deck's video
timing follows its narration."""

import base64
import shutil
import types

import pytest

from src.modules.exports import deck_video as DV
from src.modules.office_files import media_tools as M

CALLER = types.SimpleNamespace(user_id="u1", organization_id="o1", project_id=None)
PNG = base64.b64encode(b"\x89PNG fake").decode()


@pytest.fixture
def made(monkeypatch):
    from src.modules.office_files import picture_sources as P

    asked = {}

    async def resolve(caller, want, orientation="landscape"):
        asked.update(want=want, orientation=orientation)
        return {"src": f"data:image/png;base64,{PNG}", "credit": "Drawn by Aicser"}

    async def save(caller, content, name, mime):
        asked.update(name=name, mime=mime, size=len(content))
        return {"file_id": "f1", "name": name, "url": "/api/files/f1/download?inline=true", "download_url": "/api/files/f1/download"}

    monkeypatch.setattr(P, "resolve_one", resolve)
    monkeypatch.setattr(M, "_save", save)
    return asked


@pytest.mark.asyncio
async def test_auto_draws_when_picture_making_is_off(made, monkeypatch):
    async def off(caller):
        return False

    monkeypatch.setattr(M, "_picture_on", off)
    out = await M.make_picture(CALLER, {"what": "A delivery van at dawn", "orientation": "square"})
    assert made["want"] == {"draw": "A delivery van at dawn"} and made["orientation"] == "square"
    assert out["images"] == [{"url": "/api/files/f1/download?inline=true"}] and out["message"].startswith("![")
    assert made["mime"] == "image/png" and made["name"].endswith(".png")


@pytest.mark.asyncio
async def test_auto_uses_the_image_model_when_on_and_diagrams_are_drawn_from_source(made, monkeypatch):
    async def on(caller):
        return True

    monkeypatch.setattr(M, "_picture_on", on)
    await M.make_picture(CALLER, {"what": "A shop at night"})
    assert made["want"] == {"generate": "A shop at night"}
    await M.make_picture(CALLER, {"what": "flowchart LR\n A --> B", "style": "diagram"})
    assert made["want"] == {"diagram": "flowchart LR\n A --> B"}


@pytest.mark.asyncio
async def test_nothing_to_draw_is_refused():
    from src.core.tool_registry import ToolError

    with pytest.raises(ToolError):
        await M.make_picture(CALLER, {"what": "  "})


def test_a_slide_stays_as_long_as_its_narration():
    assert DV.slide_seconds(None, 6) == 6
    assert DV.slide_seconds(10.0, 6) == 10.8  # the voice and a short pause
    assert DV.slide_seconds(0.5, 6) == DV.MIN_SECONDS  # a short voice: the shortest a slide stays
    assert DV.slide_seconds(None, 1) == DV.MIN_SECONDS and DV.slide_seconds(500, 6) == DV.MAX_SECONDS
    assert DV._duration_from("  Duration: 00:01:02.50, start") == 62.5
    assert DV.notes_text({"notes": " Revenue   grew\\n 12% "}) == "Revenue grew\\n 12%"


@pytest.mark.asyncio
@pytest.mark.skipif(not shutil.which("ffmpeg"), reason="ffmpeg not installed here")
async def test_a_deck_becomes_an_mp4(monkeypatch):
    import io

    from PIL import Image

    import src.modules.exports.slide_images as SI

    def jpeg(color):
        buf = io.BytesIO()
        Image.new("RGB", (1920, 1080), color).save(buf, "JPEG")
        return buf.getvalue()

    async def images(body, **kw):
        return [jpeg("white"), jpeg("navy")]

    monkeypatch.setattr(SI, "render_slide_images", images)
    mp4 = await DV.make({"slides": [{"notes": ""}, {"notes": ""}]}, voice=False, seconds=3)
    assert mp4[4:8] == b"ftyp" and len(mp4) > 1000

"""Pictures Aicser draws: only drawing survives the cleaner, and "generate" is drawn when no image model exists."""

import pytest

from src.modules.office_files import drawn_pictures as D
from src.modules.office_files import picture_sources as P


def test_only_drawing_is_kept():
    raw = """Here it is:
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)">
  <script>alert(2)</script>
  <foreignObject><div>hi</div></foreignObject>
  <image href="https://evil.example/x.png"/>
  <style>@import url(https://evil.example/a.css); .a{fill:url(https://x/y)}</style>
  <linearGradient id="g"><stop offset="0" stop-color="#123"/></linearGradient>
  <rect width="10" height="10" fill="url(#g)" onclick="x()"/>
  <use href="#g"/><use href="https://evil.example/s.svg#a"/>
  <a href="javascript:alert(3)"><circle r="2"/></a>
</svg> done"""
    out = D.clean_svg(raw)
    assert out and out.startswith("<svg")
    for bad in ("script", "foreignObject", "<image", "onload", "onclick", "evil.example", "javascript", "@import", "<a "):
        assert bad not in out
    assert 'fill="url(#g)"' in out and 'href="#g"' in out and "<rect" in out


def test_not_an_svg():
    assert D.clean_svg("no picture here") is None
    assert D.clean_svg("<svg><g></svg>") is None  # not well-formed
    assert D.clean_svg("<svg" + " a" * 200_000 + "></svg>") is None


@pytest.mark.asyncio
async def test_generate_is_drawn_without_an_image_model(monkeypatch):
    async def none(*a, **k):
        return None

    async def drawn(caller, text, orientation):
        return {"src": "data:image/png;base64,AAAA", "credit": "Drawn by Aicser"}

    monkeypatch.setattr(P, "_load_enterprise", lambda: None)
    monkeypatch.setitem(P._RESOLVERS, "generate", none)
    monkeypatch.setattr(D, "drawn_picture", drawn)
    assert (await P.resolve_one(None, {"generate": "a delivery van"}))["credit"] == "Drawn by Aicser"
    assert (await P.resolve_one(None, {"draw": "a delivery van"}))["src"].startswith("data:image/png")
    monkeypatch.setitem(P._RESOLVERS, "search", none)
    assert await P.resolve_one(None, {"search": "a delivery van"}) is None  # a photo search is never replaced by a drawing


@pytest.mark.asyncio
async def test_a_diagram_is_drawn_from_its_source(monkeypatch):
    seen = {}

    async def diagram(caller, source, orientation):
        seen["source"] = source
        return {"src": "data:image/png;base64,BBBB", "credit": ""}

    monkeypatch.setattr(P, "_load_enterprise", lambda: None)
    monkeypatch.setattr(D, "diagram_picture", diagram)
    got = await P.resolve_one(None, {"diagram": "flowchart LR\n A --> B"})
    assert got["src"].endswith("BBBB") and seen["source"].startswith("flowchart LR")

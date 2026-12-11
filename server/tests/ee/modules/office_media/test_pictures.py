"""Pictures for slides from outside: licence-free photos with their credit, small enough for a deck, never from a
private address."""

import asyncio
import base64
import io

import pytest

PIC = pytest.importorskip("ee.modules.office_media.pictures")

from src.core.tool_registry import ToolCaller  # noqa: E402

CALLER = ToolCaller(user_id="u1", organization_id="o1")


def jpeg(w=3000, h=2000):
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (w, h), "#336699").save(buf, "JPEG")
    return buf.getvalue()


def test_pictures_are_shrunk_to_what_a_slide_needs():
    from PIL import Image

    src = PIC.shrink(jpeg())
    img = Image.open(io.BytesIO(base64.b64decode(src.split(",", 1)[1])))
    assert src.startswith("data:image/jpeg;base64,") and max(img.size) <= 1600
    assert PIC.shrink(b"not a picture") is None


def test_the_first_library_with_a_readable_photo_wins_and_keeps_its_credit(monkeypatch):
    async def none(caller, q, o):
        return []

    async def openverse(caller, q, o):
        return [{"url": "https://broken.example/a.jpg", "credit": "A"}, {"url": "https://ok.example/b.jpg", "credit": "Photo by B (CC BY 4.0)"}]

    async def download(caller, url):
        return b"junk" if "broken" in url else jpeg(800, 600)

    monkeypatch.setattr(PIC, "_pexels", none)
    monkeypatch.setattr(PIC, "_openverse", openverse)
    monkeypatch.setattr(PIC, "_download", download)
    got = asyncio.run(PIC.stock_photo(CALLER, "rice field"))
    assert got["credit"] == "Photo by B (CC BY 4.0)" and got["src"].startswith("data:image/jpeg")


def test_private_or_plain_http_addresses_are_never_fetched(monkeypatch):
    import src.shared.outbound as O
    from ee.modules.ai import web_tools as WT

    async def ok(*a, **k):
        return True

    async def private(url):
        return "169.254" not in url

    monkeypatch.setattr(WT, "outbound_ok", ok)
    monkeypatch.setattr(O, "safe_destination", private)
    assert asyncio.run(PIC._allowed(CALLER, "http://example.com/a.jpg")) is False
    assert asyncio.run(PIC._allowed(CALLER, "https://169.254.169.254/latest")) is False
    assert asyncio.run(PIC._download(CALLER, "https://169.254.169.254/latest")) is None
    assert asyncio.run(PIC._allowed(CALLER, "https://images.example.com/a.jpg")) is True


def test_no_image_model_means_no_generated_picture(monkeypatch):
    monkeypatch.delenv("AISER_IMAGE_MODEL", raising=False)
    assert asyncio.run(PIC.generated_image(CALLER, "a rice field at dawn")) is None

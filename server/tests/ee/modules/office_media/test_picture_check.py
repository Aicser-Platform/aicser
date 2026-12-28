"""Outside pictures are looked at before they go on a slide: a poor match is passed over or made again, and with no
model that can see, pictures are kept as found."""

import asyncio
import io

import pytest

PIC = pytest.importorskip("ee.modules.office_media.pictures")
CHECK = pytest.importorskip("ee.modules.office_media.picture_check")

from src.core.tool_registry import ToolCaller  # noqa: E402
from src.modules.office_files import picture_sources as P  # noqa: E402

CALLER = ToolCaller(user_id="u1", organization_id="o1")


def jpeg(colour="#336699"):
    from PIL import Image

    buf = io.BytesIO()
    Image.new("RGB", (800, 600), colour).save(buf, "JPEG")
    return buf.getvalue()


class SeeingModel:
    """A model that can see, answering from a list of verdicts."""

    def __init__(self, verdicts):
        self.verdicts, self.asked = list(verdicts), []
        self.available_models = {"m": {}}
        self.default_model = "m"

    async def generate_completion(self, messages, **kw):
        self.asked.append(messages[1]["content"][0]["text"])
        return {"content": self.verdicts.pop(0) if self.verdicts else '{"fits": true}'}


def seeing(monkeypatch, verdicts, sees=True):
    import ee.modules.agent.work_review as WR

    model = SeeingModel(verdicts)
    monkeypatch.setattr(CHECK, "_llm", lambda: model)
    monkeypatch.setattr(WR, "_vision_model", lambda llm: "m" if sees else None)
    return model


def stock(monkeypatch, n=3):
    async def none(caller, q, o):
        return []

    async def openverse(caller, q, o):
        return [{"url": f"https://ok.example/{i}.jpg", "credit": f"Photo {i}"} for i in range(n)]

    async def download(caller, url):
        return jpeg()

    monkeypatch.setattr(PIC, "_pexels", none)
    monkeypatch.setattr(PIC, "_openverse", openverse)
    monkeypatch.setattr(PIC, "_download", download)


def test_a_stock_photo_that_does_not_fit_is_passed_over_for_the_next(monkeypatch):
    stock(monkeypatch)
    model = seeing(monkeypatch, ['{"fits": false, "why": "an office, not a farm"}', '{"fits": true, "why": "rice"}'])
    got = asyncio.run(PIC.stock_photo(CALLER, "rice field"))
    assert got["credit"] == "Photo 1" and len(model.asked) == 2
    assert "Picture asked for: rice field" in model.asked[0]


def test_when_no_candidate_fits_the_picture_is_left_out(monkeypatch):
    stock(monkeypatch, n=2)
    seeing(monkeypatch, ['{"fits": false, "why": "x"}'] * 2)
    assert asyncio.run(PIC.stock_photo(CALLER, "rice field")) is None


def test_without_a_model_that_can_see_pictures_are_kept_as_found(monkeypatch):
    stock(monkeypatch)
    model = seeing(monkeypatch, ['{"fits": false}'], sees=False)
    assert asyncio.run(PIC.stock_photo(CALLER, "rice field"))["credit"] == "Photo 0" and not model.asked


def test_an_unreadable_verdict_or_a_failed_look_keeps_the_picture(monkeypatch):
    assert CHECK.read_verdict("no json here") is None and CHECK.read_verdict('{"fits": "maybe"}') is None
    assert CHECK.read_verdict('Sure: {"fits": false, "why": "blurry"}') == {"fits": False, "why": "blurry"}

    class Broken(SeeingModel):
        async def generate_completion(self, messages, **kw):
            raise RuntimeError("down")

    import ee.modules.agent.work_review as WR

    monkeypatch.setattr(CHECK, "_llm", lambda: Broken([]))
    monkeypatch.setattr(WR, "_vision_model", lambda llm: "m")
    assert asyncio.run(CHECK.check("data:image/jpeg;base64,AA", "x")) is None


def test_a_generated_image_that_does_not_fit_is_made_again_with_the_reason(monkeypatch):
    prompts = []

    async def make(caller, prompt, orientation):
        prompts.append(prompt)
        return {"src": "data:image/jpeg;base64,AA", "credit": "Generated image (m)"}

    monkeypatch.setattr(PIC, "_generate", make)
    seeing(monkeypatch, ['{"fits": false, "why": "text in the picture"}', '{"fits": true}'])
    assert asyncio.run(PIC.generated_image(CALLER, "a delivery van"))
    assert prompts == ["a delivery van", "a delivery van. Avoid this: text in the picture"]

    prompts.clear()
    seeing(monkeypatch, ['{"fits": false, "why": "a"}', '{"fits": false, "why": "b"}'])
    assert asyncio.run(PIC.generated_image(CALLER, "a delivery van")) is None and len(prompts) == 2


def test_the_slide_and_deck_colours_are_what_a_picture_is_judged_against(monkeypatch):
    from src.modules.office_files import slide_designs as D

    model = seeing(monkeypatch, [])

    async def find(caller, text, orientation):
        verdict = await CHECK.check("data:image/jpeg;base64,AA", text)
        return {"src": "data:image/jpeg;base64,AA", "credit": "c"} if verdict is None or verdict["fits"] else None

    monkeypatch.setitem(P._RESOLVERS, "search", find)
    specs = [{"design": "image_text", "title": "Harvest up 12%", "bullets": ["Rice yields rose"],
              "image": {"search": "rice field"}}]
    assert asyncio.run(P.resolve(specs, CALLER, D.palette_for({}))) == []
    asked = model.asked[0]
    assert "Slide title: Harvest up 12%" in asked and "Rice yields rose" in asked and "Deck colours: #" in asked
    assert P.slide_context.get() is None


def test_a_deck_has_an_allowance_of_checks(monkeypatch):
    seeing(monkeypatch, [])
    token = P.slide_context.set({"_checks": [1]})
    try:
        assert asyncio.run(CHECK.check("data:image/jpeg;base64,AA", "x")) == {"fits": True, "why": ""}
        assert asyncio.run(CHECK.check("data:image/jpeg;base64,AA", "x")) is None
    finally:
        P.slide_context.reset(token)

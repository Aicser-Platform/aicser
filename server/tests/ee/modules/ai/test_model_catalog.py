"""Today's models: recent ones per provider offered, never defaults; image models listed; picture making off unless
turned on."""

import pytest

from ee.modules.ai.services import model_catalog as C

DAY = 86400
ROWS = [
    {"id": "openai/gpt-9", "name": "OpenAI: GPT-9", "created": 300 * DAY, "output": ["text"], "input": ["text", "image"]},
    {"id": "openai/gpt-9:free", "name": "free copy", "created": 300 * DAY, "output": ["text"], "input": ["text"]},
    {"id": "openai/gpt-9-preview", "name": "preview", "created": 301 * DAY, "output": ["text"], "input": ["text"]},
    {"id": "openai/gpt-7", "name": "old", "created": 10 * DAY, "output": ["text"], "input": ["text"]},
    {"id": "google/nano-banana-9", "name": "Google: Nano Banana 9", "created": 299 * DAY, "output": ["image", "text"], "input": ["text"]},
    {"id": "google/nano-banana-9:batch", "name": "batch", "created": 299 * DAY, "output": ["image", "text"], "input": ["text"]},
    {"id": "google/gemini-9", "name": "Google: Gemini 9", "created": 290 * DAY, "output": ["text"], "input": ["text"]},
]


def test_recent_models_skip_copies_previews_and_old_ones():
    ids = [m["id"] for m in C.recent_models(ROWS)]
    assert ids == ["openai/gpt-9", "google/gemini-9"]


def test_latest_models_use_the_ids_each_providers_own_api_takes():
    rows = ROWS + [{"id": "anthropic/claude-opus-9.5", "name": "Anthropic: Claude Opus 9.5", "created": 300 * DAY,
                    "output": ["text"], "input": ["text"]}]
    got = C.latest_for_keys(rows)
    assert got["anthropic"] == [{"id": "claude-opus-9-5", "name": "Claude Opus 9.5"}]
    assert got["openai"][0]["id"] == "gpt-9" and got["openrouter"][0]["id"] == "openai/gpt-9"


def test_image_models_newest_first_without_batch_copies():
    assert [m["id"] for m in C.image_models(ROWS)] == ["google/nano-banana-9"]


def test_new_models_are_tagged_and_never_fallbacks():
    from ee.modules.ai.services.model_tags import tags_for

    assert "new" in tags_for({"model": "openrouter/openai/gpt-9", "is_catalog": True})


@pytest.mark.asyncio
async def test_picture_making_is_off_unless_turned_on(monkeypatch):
    import ee.modules.ai.services.org_ai_settings as S
    from ee.modules.office_media import pictures as P

    async def nothing(*a, **k):
        return None

    async def on(*a, **k):
        return {"enabled": True, "model": "google/nano-banana-9"}

    monkeypatch.delenv("AISER_IMAGE_MODEL", raising=False)
    monkeypatch.setattr(S, "read_section", nothing)
    assert (await P.image_setting("o1")) == {"enabled": False, "model": C.DEFAULT_IMAGE_MODEL}
    monkeypatch.setattr(S, "read_section", on)
    assert (await P.image_setting("o1"))["model"] == "google/nano-banana-9"

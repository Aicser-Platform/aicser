"""Voice input spells names the way the company writes them (voice_vocabulary.py): words from the person's screen first,
then the organization's own, capped; handed to self-hosted Whisper as its prompt and to audio models as spellings."""

import pytest

from src.modules.ai.services import voice_vocabulary as V


def test_screen_words_keep_short_text_only():
    raw = ["Invoices", "  Amount   due ", "1,250.00", "x", "y" * 200, {"evil": 1}, "Angkor Mart"]
    assert V.screen_words(raw) == ["Invoices", "Amount due", "Angkor Mart"]
    assert V.screen_words("Invoices") == []
    assert len(V.screen_words([f"Word {i}" for i in range(500)])) == V.MAX_SCREEN_WORDS


def test_the_screen_comes_first_then_the_organization_without_repeats_and_within_the_limit():
    merged = V.merge(["Credit note", "Angkor Mart"], ["angkor mart", "Aicser Shop", "Sokha Chan"])
    assert merged == ["Credit note", "Angkor Mart", "Aicser Shop", "Sokha Chan"]
    long = V.merge([f"Customer {i:03d}" for i in range(80)], ["Aicser Shop"])
    assert sum(len(w) + 2 for w in long) <= V.MAX_CHARS


def test_prompts_for_whisper_and_for_models():
    assert V.whisper_prompt(["Angkor Mart", "Sokha Chan"]) == "Angkor Mart, Sokha Chan."
    assert V.whisper_prompt([]) == ""
    assert "Angkor Mart; Sokha Chan" in V.model_hint(["Angkor Mart", "Sokha Chan"])
    assert V.model_hint([]) == ""


@pytest.mark.asyncio
async def test_without_an_organization_only_the_screen_is_used():
    assert await V.words_for(None, ["Invoices", "Amount due"]) == ["Invoices", "Amount due"]


@pytest.mark.asyncio
async def test_self_hosted_whisper_receives_the_words(monkeypatch):
    import httpx

    from src.modules.ai.services import multimodal_ingestion as M

    sent = {}

    class _Client:
        def __init__(self, *a, **k):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def post(self, url, files=None, data=None, headers=None):
            sent.update(data)
            return httpx.Response(200, json={"text": "Angkor Mart owes 1250"}, request=httpx.Request("POST", url))

    monkeypatch.setattr(httpx, "AsyncClient", _Client)
    text = await M._transcribe_self_hosted("http://whisper:8000/v1", b"RIFF", "audio/wav",
                                           vocabulary=["Angkor Mart", "Amount due"])
    assert text == "Angkor Mart owes 1250"
    assert sent["prompt"] == "Angkor Mart, Amount due."
    sent.clear()
    await M._transcribe_self_hosted("http://whisper:8000/v1", b"RIFF", "audio/wav")
    assert "prompt" not in sent

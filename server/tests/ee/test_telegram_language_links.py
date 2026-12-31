"""Telegram's fixed words are English unless somebody chose Khmer, and app pages arrive as links that open, never as a
bare path Telegram reads as a bot command."""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from src.core.edition import is_ee_enabled

pytestmark = pytest.mark.skipif(not is_ee_enabled(), reason="Telegram is enterprise-only")

TASK = "/my-work?tab=tasks&task=6312ae9b-ff2c-435f-bb65-90e758676e58"


@pytest.fixture
def address(monkeypatch):
    def at(url: str) -> None:
        monkeypatch.setenv("PUBLIC_URL", url)

    return at


def test_a_page_alone_on_a_line_becomes_a_link_or_goes(address):
    from src.modules.telegram import formatting

    address("https://app.aicser.com")
    out = formatting.to_html(f"**Done.** All good.\n\n{TASK}")
    assert "<b>Done.</b>" in out and "**" not in out
    assert f'<a href="https://app.aicser.com{TASK.replace("&", "&amp;")}">Open in Aicser</a>' in out
    assert "\n/my-work" not in out
    # This computer only (development): nothing Telegram could open, so the path goes instead of a broken command.
    address("http://localhost:3000")
    assert "/my-work" not in formatting.to_html(f"Done.\n{TASK}")
    # A bot command in a sentence stays as it is.
    assert "Send /recap to choose" in formatting.to_html("Send /recap to choose")


def test_markdown_links_to_app_pages_get_the_full_address(address):
    from src.modules.telegram import formatting

    address("https://app.aicser.com")
    assert formatting.to_html("[the task](/agent?tab=tasks)") == '<a href="https://app.aicser.com/agent?tab=tasks">the task</a>'


def test_the_page_moves_to_an_open_button(address):
    from src.modules.telegram import formatting

    address("https://app.aicser.com")
    text = f"Here you go.\n\nhttps://app.aicser.com{TASK}"
    assert formatting.without_link(text, f"https://app.aicser.com{TASK}") == "Here you go."
    assert formatting.open_button(TASK, "km") == [[{"text": "បើកក្នុង Aicser", "url": f"https://app.aicser.com{TASK}"}]]
    address("http://localhost:3000")
    assert formatting.open_button(TASK) == []


def test_english_unless_chosen():
    from src.modules.telegram import language

    assert language.supported(None) is None
    assert language.supported("km-KH") == "km"
    assert language.supported("fr") == "en"


@pytest.mark.asyncio
async def test_a_person_gets_their_own_choice_then_their_telegram_then_english(monkeypatch):
    from src.modules.telegram import language, recaps
    from src.modules.telegram import auth

    async def nobody(chat_id):
        return None

    monkeypatch.setattr(auth, "get_user_by_chat_id", nobody)
    assert await language.for_person(1, SimpleNamespace(language_code="km"), "org") == "km"
    assert await language.for_person(1, SimpleNamespace(language_code=None), "org") == "en"

    async def linked(chat_id):
        return SimpleNamespace(id="u1")

    async def chosen(org, user_id):
        return {"language": "en"}

    monkeypatch.setattr(auth, "get_user_by_chat_id", linked)
    monkeypatch.setattr(recaps, "settings_of", chosen)
    # Linked: their Aicser choice wins over the Telegram app's language.
    assert await language.for_person(1, SimpleNamespace(language_code="km"), "org") == "en"

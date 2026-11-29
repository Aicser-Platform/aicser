"""What Aicser says back in a chat thread reads as words, never as data."""
from types import SimpleNamespace

from ee.modules.agent.channel_chat import finished_text


def test_follow_ups_are_shown_by_their_label():
    run = SimpleNamespace(status="completed", result={"answer": "Sales rose 4%.", "follow_ups": [
        {"label": "Which branch grew most?", "goal": "Compare branch growth"}, "Plain older follow-up"]})
    text = finished_text(run, "https://x/run")
    assert "• Which branch grew most?" in text and "• Plain older follow-up" in text
    assert "{" not in text

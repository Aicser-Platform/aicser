"""A reminder in an app comes to the person's chat apps with Done, and Done there closes it as the person."""
import pytest

from src.modules.agent import channel_chat as C


def test_a_reminder_has_a_done_button():
    assert C.buttons_for({"type": "todo"}) == [("Done", "done")]
    assert C.buttons_for({"type": "decision"}) == [("Approve", "ok"), ("Reject", "no")]


@pytest.mark.asyncio
async def test_done_closes_the_reminder_as_the_person(monkeypatch):
    from src.modules.apps import work

    closed = []

    async def close_item(item_id, user_id, status="done"):
        if user_id != "u1":
            raise work.AppError("Not found.")
        closed.append(item_id)
        return {"id": item_id}

    monkeypatch.setattr(work, "close_item", close_item)
    assert await C.act("r:item-1", "done", "u1") == "Marked done."
    assert await C.act("r:item-1", "done", "u2") == "That's no longer on your list."
    assert closed == ["item-1"]
    assert len("agent:done:r:" + "0" * 36) <= 64  # fits Telegram's button data

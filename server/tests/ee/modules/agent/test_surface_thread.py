"""Ask AI inside a file keeps one thread per file: found again on any device, created once."""
import asyncio

from ee.modules.agent import surfaces as SF

DOC = {"kind": "doc", "id": "d1", "title": "Q3 report"}


def test_the_files_latest_conversation_is_reused(monkeypatch):
    async def latest(user_id, org, surface):
        return "conv-9"

    monkeypatch.setattr(SF, "_latest_run_conversation", latest)
    assert asyncio.run(SF.thread_conversation("u1", "o1", None, DOC)) == "conv-9"


def test_a_first_question_starts_a_thread_named_after_the_file(monkeypatch):
    made = {}

    async def latest(user_id, org, surface):
        return None

    class Service:
        async def create(self, obj, user_id=None):
            made.update(title=obj.title, meta=obj.json_metadata, user=user_id)
            return {"id": "conv-new"}

    import src.modules.chats.conversations.service as CS
    monkeypatch.setattr(SF, "_latest_run_conversation", latest)
    monkeypatch.setattr(CS, "ConversationService", Service)
    assert asyncio.run(SF.thread_conversation("u1", "o1", "p1", DOC)) == "conv-new"
    assert made["title"] == "Doc: Q3 report" and '"surface_ref_id": "d1"' in made["meta"] and made["user"] == "u1"


def test_a_thread_that_cant_be_made_never_stops_the_task(monkeypatch):
    async def broken(*a):
        raise RuntimeError("db down")

    monkeypatch.setattr(SF, "_latest_run_conversation", broken)
    assert asyncio.run(SF.thread_conversation("u1", None, None, DOC)) is None

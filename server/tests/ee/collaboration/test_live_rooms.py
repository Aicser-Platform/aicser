"""Live co-editing rooms: who may join and change, what others hear, and that a save reaches the room."""
import asyncio
import time

import pytest

from ee.modules.collaboration import live as L


class FakeSio:
    def __init__(self):
        self.sessions, self.rooms, self.sent = {}, {}, []

    async def get_session(self, sid):
        return self.sessions.setdefault(sid, {})

    async def save_session(self, sid, session):
        self.sessions[sid] = session

    async def enter_room(self, sid, room):
        self.rooms.setdefault(room, set()).add(sid)

    async def leave_room(self, sid, room):
        self.rooms.get(room, set()).discard(sid)

    async def emit(self, event, data, room=None, to=None, skip_sid=None):
        targets = {to} if to else set(self.rooms.get(room, set())) - {skip_sid}
        self.sent.append((event, data, targets))

    def heard(self, sid, event):
        return [d for e, d, t in self.sent if e == event and sid in t]


@pytest.fixture
def world(monkeypatch):
    roles = {"ana": "edit", "bo": "edit", "cy": "view"}

    async def access(kind, file_id, user_id, organization_id=None):
        return roles.get(user_id), "org"

    async def allowed(org, user_id=None):
        return True

    async def name(user_id):
        return user_id.title()

    monkeypatch.setattr(L, "access_for", access)
    monkeypatch.setattr(L, "may_collaborate", allowed)
    monkeypatch.setattr(L, "person", name)
    monkeypatch.setattr(L, "_store", L._Memory())
    sio = FakeSio()
    live = L.Live(sio, lambda u: "#000")
    for sid, user in (("s-ana", "ana"), ("s-bo", "bo"), ("s-cy", "cy"), ("s-dee", "dee")):
        sio.sessions[sid] = {"user": {"user_id": user}}
    return live, sio, roles


def _ask(sid, epoch, **more):
    return {"kind": "document", "id": "f1", "epoch": epoch, **more}


async def test_the_first_editor_fills_the_room_and_the_others_get_its_updates(world):
    live, sio, _ = world
    a = await live.join("s-ana", {"kind": "document", "id": "f1", "client_id": 1})
    assert a["ok"] and a["seed"] and a["role"] == "edit" and a["updates"] == []
    assert (await live.update("s-ana", _ask("s-ana", a["epoch"], u=b"one")))["ok"]
    b = await live.join("s-bo", {"kind": "document", "id": "f1", "client_id": 2})
    assert b["ok"] and not b["seed"] and b["updates"] == [b"one"] and b["epoch"] == a["epoch"]
    await live.update("s-ana", _ask("s-ana", a["epoch"], u=b"two"))
    assert [d["u"] for d in sio.heard("s-bo", "live:update")] == [b"two"]
    assert not sio.heard("s-ana", "live:update")  # not echoed back
    peers = sio.heard("s-ana", "live:peers")[-1]["peers"]
    assert [(p["name"], p["saves"]) for p in peers] == [("Ana", True), ("Bo", False)]


async def test_a_viewer_follows_but_cannot_change_and_a_stranger_cannot_join(world):
    live, sio, _ = world
    a = await live.join("s-ana", {"kind": "document", "id": "f1"})
    c = await live.join("s-cy", {"kind": "document", "id": "f1"})
    assert c["ok"] and c["role"] == "view" and not c["seed"]
    assert (await live.update("s-cy", _ask("s-cy", c["epoch"], u=b"x")))["reason"] == "view"
    assert (await live.join("s-dee", {"kind": "document", "id": "f1"})) == {"ok": False, "reason": "access"}
    assert (await live.join("s-ana", {"kind": "spreadsheet", "id": "f1"}))["ok"] is False
    assert (await live.update("s-ana", _ask("s-ana", "another-epoch", u=b"x")))["reason"] == "rejoin"
    assert a["ok"]


async def test_losing_access_closes_the_room_for_that_person(world, monkeypatch):
    live, sio, roles = world
    b = await live.join("s-bo", {"kind": "document", "id": "f1"})
    roles["bo"] = None
    sio.sessions["s-bo"]["live"]["live:document:f1"]["checked"] = time.time() - L.RECHECK_SECONDS - 1
    assert (await live.update("s-bo", _ask("s-bo", b["epoch"], u=b"x")))["ok"] is False
    assert sio.heard("s-bo", "live:closed")


async def test_when_the_saver_leaves_the_next_editor_saves(world):
    live, sio, _ = world
    a = await live.join("s-ana", {"kind": "document", "id": "f1"})
    await live.join("s-cy", {"kind": "document", "id": "f1"})
    await live.join("s-bo", {"kind": "document", "id": "f1"})
    await live.gone("s-ana")
    peers = sio.heard("s-bo", "live:peers")[-1]["peers"]
    assert {p["name"]: p["saves"] for p in peers} == {"Cy": False, "Bo": True}  # a viewer never saves
    assert a["ok"]


async def test_compacting_keeps_what_came_after(world):
    live, sio, _ = world
    a = await live.join("s-ana", {"kind": "document", "id": "f1"})
    for u in (b"1", b"2", b"3"):
        await live.update("s-ana", _ask("s-ana", a["epoch"], u=u))
    assert (await live.compact("s-ana", _ask("s-ana", a["epoch"], state=b"12", count=2)))["ok"]
    assert await L.store().log("live:document:f1") == [b"12", b"3"]
    assert not (await live.compact("s-ana", _ask("s-ana", a["epoch"], state=b"x", count=9)))["ok"]


def test_only_the_longest_there_who_may_edit_saves_and_the_gone_drop_out():
    now = time.time()
    peers = {"v": {"role": "view", "joined": 1, "seen": now}, "e2": {"role": "edit", "joined": 3, "seen": now},
             "e1": {"role": "edit", "joined": 2, "seen": now}, "old": {"role": "edit", "joined": 0, "seen": now - 999}}
    there = L.alive(peers, now)
    assert [p["sid"] for p in there] == ["v", "e1", "e2"] and [p["saves"] for p in there] == [False, True, False]


@pytest.mark.skipif(__import__("os").getenv("SANDBOX_TEST_DATABASE") != "1", reason="needs the test database")
async def test_a_save_from_anywhere_tells_the_room_with_the_saver(monkeypatch):
    import uuid

    from sqlalchemy import text

    from src.core.request_id import LIVE_SESSION
    import src.db.registry  # noqa: F401 - every table the models point at
    from src.db import session as S
    from src.modules.notebooks.models import Notebook

    told = []

    async def fake(kind, file_id, version, session=None, actor="person"):
        told.append((kind, file_id, version, session))

    import sys

    for name in ("ee.modules.collaboration.live", "src.modules.collaboration.live"):
        if name in sys.modules:
            monkeypatch.setattr(sys.modules[name], "announce_save", fake)
    L.install_save_notices()
    await S.async_engine.dispose()
    uid = uuid.uuid4()
    async with S.async_session() as db:
        await db.execute(text("INSERT INTO users (id, user_id, email, username) VALUES (:u, :u, :e, :n)"),
                         {"u": uid, "e": f"{uid.hex[:8]}@example.org", "n": uid.hex[:12]})
        nb = Notebook(user_id=uid, title="Live", cells=[], version=1)
        db.add(nb)
        await db.commit()
        token = LIVE_SESSION.set("sock-123456")
        nb.version += 1
        await db.commit()
        LIVE_SESSION.reset(token)
        nb.title = "no version change"
        await db.commit()
        await asyncio.sleep(0.05)
        await db.delete(nb)
        await db.execute(text("DELETE FROM users WHERE id = :u"), {"u": uid})
        await db.commit()
    await S.async_engine.dispose()
    assert told == [("notebook", str(nb.id), 2, "sock-123456")]

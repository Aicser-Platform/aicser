"""A private recording opens for someone a share check vouches for (EE: posted in their conversation) — to watch only."""

import uuid
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.modules.recordings import service as S

OWNER, READER = str(uuid.uuid4()), str(uuid.uuid4())


class _Db:
    def __init__(self, rec):
        self.rec = rec

    async def execute(self, _query):
        rec = self.rec
        return SimpleNamespace(scalars=lambda: SimpleNamespace(first=lambda: rec))


def _rec(**kw):
    base = dict(id=uuid.uuid4(), user_id=OWNER, is_deleted=False, visibility="private", status="ready",
                organization_id=None, project_id=None)
    return SimpleNamespace(**{**base, **kw})


@pytest.fixture
def shares(monkeypatch):
    checks = []
    monkeypatch.setattr(S, "SHARED_BY", checks)
    return checks


@pytest.mark.asyncio
async def test_private_stays_private_without_a_share(shares):
    with pytest.raises(HTTPException):
        await S.load(_Db(_rec()), str(uuid.uuid4()), SimpleNamespace(user_id=READER))


@pytest.mark.asyncio
async def test_a_share_opens_it_to_watch_but_never_to_change(shares):
    rec = _rec()

    async def posted(db, r, user):
        return r is rec and user == READER

    shares.append(posted)
    assert await S.load(_Db(rec), str(uuid.uuid4()), SimpleNamespace(user_id=READER)) is rec
    with pytest.raises(HTTPException):
        await S.load(_Db(rec), str(uuid.uuid4()), SimpleNamespace(user_id=READER), write=True)
    with pytest.raises(HTTPException):
        await S.load(_Db(_rec(status="recording")), str(uuid.uuid4()), SimpleNamespace(user_id=READER))


@pytest.mark.asyncio
async def test_a_broken_share_check_opens_nothing(shares):
    async def broken(db, r, user):
        raise RuntimeError("boom")

    shares.append(broken)
    with pytest.raises(HTTPException):
        await S.load(_Db(_rec()), str(uuid.uuid4()), SimpleNamespace(user_id=READER))


def test_channels_register_their_share_check():
    import src.modules.channels.service as channels

    assert channels.recording_posted_for in S.SHARED_BY

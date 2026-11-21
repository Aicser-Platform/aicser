"""Publish approval requests count as "Needs me" only while the link, agent or post is still pending."""

from types import SimpleNamespace

import pytest

from src.modules.notifications.inbox_service import _approvals_still_waiting


class _Result:
    def __init__(self, rows=None, scalar=None):
        self._rows, self._scalar = rows or [], scalar

    def fetchall(self):
        return self._rows

    def scalar(self):
        return self._scalar


class _Db:
    def __init__(self, pending, tables):
        self.pending, self.tables, self.asked = pending, tables, []

    async def execute(self, stmt, params):
        sql = str(stmt)
        if "to_regclass" in sql:
            return _Result(scalar=params["t"] if params["t"] in self.tables else None)
        table = sql.split(" FROM ")[1].split()[0]
        self.asked.append(table)
        return _Result(rows=[(i,) for i in params["ids"] if i in self.pending.get(table, ())])


def _n(id, **meta):
    post = meta.pop("postId", None)
    return SimpleNamespace(id=id, metadata=meta, postId=post)


@pytest.mark.asyncio
async def test_only_undecided_requests_wait():
    notices = [
        _n("n1", kind="share_link", state="waiting", link_id="L1"),
        _n("n2", kind="share_link", state="waiting", link_id="L2"),  # already approved: no longer pending
        _n("n3", kind="share_link", state="approved", link_id="L1"),  # an outcome, never work
        _n("n4", kind="ai_agent", state="waiting", agent_id="A1"),
        _n("n5", status="pending", postId="P1"),
    ]
    db = _Db({"share_links": {"L1"}, "feed_posts": {"P1"}}, tables={"share_links", "feed_posts"})
    assert await _approvals_still_waiting(db, notices) == {"n1", "n5"}
    assert "embed_assistants" not in db.asked  # not in this edition: not queried

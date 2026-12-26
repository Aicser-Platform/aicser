"""Putting back in English what an earlier setup machine-translated: only words still in Khmer script change."""

from __future__ import annotations

import types
from unittest.mock import AsyncMock, patch

import pytest

from ee.modules.company import setup as SU
from ee.modules.company import templates as T


class _Rows:
    def __init__(self, value=None, row=None):
        self.value, self.row = value, row

    def scalar(self):
        return self.value

    def mappings(self):
        return self

    def first(self):
        return self.row


class _Db:
    def __init__(self, rows):
        self.rows, self.updates, self.committed = rows, [], False

    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def execute(self, stmt, params=None):
        sql = str(stmt)
        if "to_regclass" in sql:
            return _Rows(value=params["t"])
        if sql.startswith("UPDATE"):
            self.updates.append((sql, params))
            return _Rows()
        table = sql.split(" FROM ")[1].split(" ")[0]
        return _Rows(row=self.rows.get((table, params["i"])))

    async def commit(self):
        self.committed = True


def _template():
    tid = next(iter(T.TEMPLATES))
    template = T.TEMPLATES[tid]
    items = T.items_up_to(template, T.STAGES[-1])
    return tid, template, items["departments"][0], items["departments"][1]


@pytest.mark.asyncio
async def test_khmer_names_go_back_to_english_and_english_renames_stay():
    tid, template, translated, renamed = _template()
    setup = types.SimpleNamespace(template_id=tid, items={translated["key"]: {"kind": "department", "id": "d1"},
                                                          renamed["key"]: {"kind": "department", "id": "d2"}})
    db = _Db({("projects", "d1"): {"name": "ផ្នែកលក់"}, ("projects", "d2"): {"name": "Our own name"}})
    with patch.object(SU, "_load", AsyncMock(return_value=setup)), \
         patch.object(SU, "_localized", AsyncMock(return_value=template)), \
         patch.object(SU, "async_session", lambda: db):
        preview = await SU.english_names("o1")
        assert preview == {"changes": [{"key": translated["key"], "kind": "department", "from": "ផ្នែកលក់",
                                        "to": translated["name"]}], "applied": False}
        assert db.updates == []
        done = await SU.english_names("o1", apply=True)
    assert done["applied"] is True and db.committed
    [(sql, params)] = db.updates
    assert sql.startswith("UPDATE projects SET name = :name") and params == {"name": translated["name"], "i": "d1"}


@pytest.mark.asyncio
async def test_nothing_to_do_without_a_setup():
    with patch.object(SU, "_load", AsyncMock(return_value=None)):
        assert await SU.english_names("o1", apply=True) == {"changes": [], "applied": False}

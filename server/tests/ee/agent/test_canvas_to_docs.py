"""A canvas document opened in Docs is the person's own copy; someone else's isn't found."""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from src.modules.agent import documents as D
from src.modules.agent import router as R
from src.modules.office_files import router as O


@pytest.fixture
def caller(monkeypatch):
    c = SimpleNamespace(user_id="u1", organization_id="o1", project_id="p1")

    async def _caller(token, org, project_id=None):
        return c

    monkeypatch.setattr(R, "_caller", _caller)
    return c


@pytest.mark.asyncio
async def test_opens_as_a_docs_document(monkeypatch, caller):
    made = {}

    async def load(org, user, document_id, version=None):
        assert (org, user, document_id, version) == ("o1", "u1", "d1", 2)
        return {"title": "Plan", "content": "# Goals\n\nGrow **fast**."}

    async def create(db, who, body):
        made.update(who=who, body=body)
        return SimpleNamespace(id="f1")

    monkeypatch.setattr(D, "load", load)
    monkeypatch.setattr(O, "_create", create)
    out = await R.document_to_docs("d1", 2, {}, "o1")
    assert out == {"file_id": "f1", "url": "/docs/f1"}
    assert made["who"] is caller
    assert (made["body"].kind, made["body"].title, made["body"].project_id) == ("document", "Plan", "p1")
    content = made["body"].body["content"]["content"]
    assert [n["type"] for n in content] == ["heading", "paragraph"]


@pytest.mark.asyncio
async def test_not_found_for_anyone_else(monkeypatch, caller):
    async def load(*a, **k):
        raise LookupError

    monkeypatch.setattr(D, "load", load)
    with pytest.raises(HTTPException) as e:
        await R.document_to_docs("d1", None, {}, "o1")
    assert e.value.status_code == 404

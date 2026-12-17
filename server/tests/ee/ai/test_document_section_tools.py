"""search_documents gives each passage's document and page and marks long documents; document_outline and
read_document_section open a long document by its sections, refusing documents the person can't read."""

import types
import uuid

import pytest

from src.core.tool_registry import ToolError
from ee.modules.ai import agent_edit_tools as A

DOC = uuid.uuid4()
OUTLINE = [{"id": "s1", "title": "1. Scope", "level": 1, "start_page": 1, "end_page": 2, "heading": None, "preview": "…"},
           {"id": "s2", "title": "2. Fees", "level": 1, "start_page": 3, "end_page": 3, "heading": None, "preview": "…"}]


class _Result:
    def __init__(self, rows):
        self._rows = rows

    def all(self):
        return self._rows


class _Db:
    def __init__(self, doc, rows):
        self.doc, self.rows = doc, rows

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def get(self, model, key):
        return self.doc if key == self.doc.id else None

    async def execute(self, stmt):
        return _Result(self.rows)


@pytest.fixture
def world(monkeypatch):
    import src.db.session as session
    import src.modules.knowledge.access as access

    doc = types.SimpleNamespace(id=DOC, filename="contract.pdf", status="ready", data_source_id="lib", source_acl=None,
                                doc_metadata={"page_count": 3, "outline": OUTLINE})
    chunks = [("scope text", 0, {"page_number": 1}), ("more scope", 1, {"page_number": 2}),
              ("fee is $10", 2, {"page_number": 3})]
    allowed = {"ok": True}

    async def can_use(db, user, source, level):
        return allowed["ok"]

    async def viewer(user_id):
        return {"email": "a@x.example"}

    monkeypatch.setattr(access, "can_use_knowledge_source", can_use)
    monkeypatch.setattr(access, "viewer_for", viewer)
    monkeypatch.setattr(session, "async_session", lambda: _Db(doc, chunks))
    return types.SimpleNamespace(doc=doc, allowed=allowed,
                                 caller=types.SimpleNamespace(user_id=str(uuid.uuid4()), organization_id=None))


async def test_outline_lists_sections_with_pages(world):
    out = await A.document_outline(world.caller, {"document_id": str(DOC)})
    assert out["pages"] == 3 and [s["title"] for s in out["sections"]] == ["1. Scope", "2. Fees"]
    assert "heading" not in out["sections"][0]


async def test_a_section_is_read_whole_with_pages_to_cite(world):
    out = await A.read_document_section(world.caller, {"document_id": str(DOC), "section_id": "s1"})
    assert out["text"] == "[page 1]\nscope text\n[page 2]\nmore scope" and out["pages"] == [1, 2]
    pages = await A.read_document_section(world.caller, {"document_id": str(DOC), "from_page": 3})
    assert pages["text"] == "[page 3]\nfee is $10"


async def test_documents_the_person_cannot_read_are_refused(world):
    world.allowed["ok"] = False
    with pytest.raises(ToolError):
        await A.document_outline(world.caller, {"document_id": str(DOC)})
    world.allowed["ok"] = True
    world.doc.source_acl = {"emails": ["someone-else@x.example"]}  # the drive shares it with someone else only
    with pytest.raises(ToolError):
        await A.read_document_section(world.caller, {"document_id": str(DOC), "section_id": "s1"})
    with pytest.raises(ToolError):
        await A.document_outline(world.caller, {"document_id": "not-a-uuid"})


async def test_short_documents_say_search_already_reads_them(world):
    world.doc.doc_metadata = {"page_count": 2}
    out = await A.document_outline(world.caller, {"document_id": str(DOC)})
    assert "sections" not in out and "short" in out["message"]


async def test_search_passages_carry_document_page_and_outline_mark(world, monkeypatch):
    import src.modules.knowledge.services.rag_retrieval_service as R

    hit = R.RetrievedChunk(chunk_id="c", document_id=str(DOC), content="fee is $10", score=0.9, token_count=4,
                           metadata={"page_number": 3, "section_title": "2. Fees"}, document_filename="contract.pdf")

    class Service:
        def __init__(self, db):
            pass

        async def retrieve(self, **kw):
            return [hit]

    monkeypatch.setattr(R, "RAGRetrievalService", Service)
    import src.db.session as session

    monkeypatch.setattr(session, "async_session", lambda: _Db(world.doc, [(DOC, world.doc.doc_metadata)]))
    out = await A.search_documents(world.caller, {"query": "fees", "library_id": "lib"})
    p = out["passages"][0]
    assert (p["document_id"], p["page"], p["section"], p["has_outline"]) == (str(DOC), 3, "2. Fees", True)
    assert "document_outline" in out["note"]

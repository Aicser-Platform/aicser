"""Step 4: documents join the knowledge graph (what they're about, the notes they link to); Ask's scope."""

import json
import uuid

import pytest
import src.db.registry  # noqa: F401
from sqlalchemy import select, text

from src.modules.ontology import linking as L


def test_entities_are_typed_named_things_never_people_and_deduplicated():
    content = json.dumps({"entities": [
        {"name": "Acme Corp", "type": "organization"}, {"name": "acme corp", "type": "organization"},
        {"name": "Sokha Chan", "type": "person"}, {"name": "Siem Reap", "type": "place"}, {"name": "x", "type": "product"}]})
    assert L.parse_entities(content) == [{"name": "Acme Corp", "type": "organization"}, {"name": "Siem Reap", "type": "place"}]
    assert L.parse_entities("not json") == []
    assert L.entity_key("organization", "  Acme   Corp ") == "named:organization:acme corp"


def test_restricted_documents_stay_out_of_the_shared_graph():
    assert L.shared(None) and L.shared({"anyone": True})
    assert not L.shared({"owner_email": "ana@shop.com", "emails": [], "anyone": False})


class _LLM:
    async def generate_completion(self, **_):
        return {"success": True, "content": json.dumps({"entities": [{"name": "Acme Corp", "type": "organization"}]})}


@pytest.fixture
async def db():
    from src.db import session as db_session

    await db_session.async_engine.dispose()  # each test has its own event loop
    async with db_session.async_engine.begin() as conn:
        await conn.execute(text("ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS source_acl jsonb"))
    yield db_session
    await db_session.async_engine.dispose()


async def _org(db_session, org, project=None):
    from src.modules.organizations.models import Organization

    async with db_session.async_session() as s:
        if await s.get(Organization, uuid.UUID(org)) is None:
            s.add(Organization(id=uuid.UUID(org), name="Linking test"))
            await s.flush()
        if project:
            await s.execute(text("INSERT INTO projects (id, organization_id, name) VALUES (CAST(:p AS uuid), CAST(:o AS uuid), 'P') "
                                 "ON CONFLICT DO NOTHING"), {"p": project, "o": org})
        await s.commit()


async def _source(db_session, *, user, org, project=None, name="Notes"):
    from src.modules.data.models import DataSource

    await _org(db_session, org, project)
    async with db_session.async_session() as s:
        ds = DataSource(id=str(uuid.uuid4()), name=name, type="knowledge_base", format="knowledge_base",
                        connection_config={}, user_id=uuid.UUID(user), organization_id=uuid.UUID(org),
                        project_id=uuid.UUID(project) if project else None, is_active=True)
        s.add(ds)
        await s.commit()
        return ds.id


@pytest.mark.asyncio
async def test_a_note_links_to_what_it_is_about_and_to_the_notes_it_names(db):
    from src.modules.knowledge.models import DocumentChunk, KnowledgeDocument
    from src.modules.ontology.models import OntologyEdge, OntologyNode
    user, org = str(uuid.uuid4()), str(uuid.uuid4())
    ds = await _source(db, user=user, org=org)
    async with db.async_session() as s:
        plan = KnowledgeDocument(id=uuid.uuid4(), data_source_id=ds, user_id=uuid.UUID(user), filename="Plan.md", status="ready",
                                 doc_metadata={"links": ["Pricing"], "tags": ["q3"]})
        pricing = KnowledgeDocument(id=uuid.uuid4(), data_source_id=ds, user_id=uuid.UUID(user), filename="Pricing.md", status="ready")
        private = KnowledgeDocument(id=uuid.uuid4(), data_source_id=ds, user_id=uuid.UUID(user), filename="Diary.md", status="ready",
                                    source_acl={"owner_email": "ana@shop.com", "anyone": False})
        s.add_all([plan, pricing, private])
        await s.flush()
        s.add(DocumentChunk(document_id=plan.id, data_source_id=ds, chunk_index=0, content="Acme Corp renewal plan for Q3."))
        await s.commit()
    counts = await L.link_document(str(plan.id), llm=_LLM())
    assert counts == {"entities": 1, "links": 1, "tags": 1}
    assert await L.link_document(str(private.id), llm=_LLM()) == {"entities": 0, "links": 0, "tags": 0}
    async with db.async_session() as s:
        names = set((await s.execute(select(OntologyNode.props["name"].astext).where(OntologyNode.tenant_id == org))).scalars())
        edges = (await s.execute(select(OntologyEdge.edge_type).where(OntologyEdge.tenant_id == org))).scalars().all()
    assert {"Acme Corp", "#q3", "Plan.md", "Pricing.md"} <= names and "Diary.md" not in names
    assert sorted(edges) == ["MENTIONS", "MENTIONS", "RELATED_TO"]


@pytest.mark.asyncio
async def test_ask_scope_picks_my_libraries_or_the_projects_or_the_organizations(db, monkeypatch):
    from src.modules.knowledge import access
    from ee.modules.knowledge.kb_context import sources_in_scope

    async def can_use(_db, _uid, _ds, _mode):
        return True

    monkeypatch.setattr(access, "can_use_knowledge_source", can_use)
    me, other, org, project = (str(uuid.uuid4()) for _ in range(4))
    mine = await _source(db, user=me, org=org)
    theirs_in_project = await _source(db, user=other, org=org, project=project)
    theirs_elsewhere = await _source(db, user=other, org=org)
    assert await sources_in_scope(me, "me", organization_id=org) == [mine]
    assert set(await sources_in_scope(me, "project", organization_id=org, project_id=project)) == {mine, theirs_in_project}
    assert set(await sources_in_scope(me, "organization", organization_id=org)) == {mine, theirs_in_project, theirs_elsewhere}
    assert await sources_in_scope(me, "everything", organization_id=org) == []

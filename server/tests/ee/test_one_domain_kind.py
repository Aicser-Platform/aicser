"""One organization catalog: one kind of domain, one golden record per name, certified definitions for every
project, and one connection per database. Database parts run on PostgreSQL in a schema of their own."""

import importlib.util
import os
import pathlib
import uuid

import pytest

os.environ.setdefault("AISER_EDITION", "enterprise")

ORG = uuid.uuid4()
USER = uuid.uuid4()


@pytest.fixture
async def db():
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

    from ee.modules.master_data.models import MasterEntity
    from src.core.config import settings
    from src.modules.catalog.models import CatalogAnnotation, CatalogChange, GlossaryTerm
    import src.modules.data.models  # noqa: F401  (semantic_domain_sources points at data_sources)
    from src.modules.semantic_domains.models import SemanticDomain, SemanticDomainSource

    url = str(getattr(settings, "DATABASE_URL", "") or "")
    if not url.startswith("postgresql+asyncpg://"):
        pytest.skip("no PostgreSQL database configured")
    schema = f"test_domains_{uuid.uuid4().hex[:10]}"
    engine = create_async_engine(url, connect_args={"server_settings": {"search_path": schema}})
    async with engine.begin() as conn:
        await conn.execute(text(f'CREATE SCHEMA "{schema}"'))
    scoped = engine.execution_options(schema_translate_map={None: schema})
    async with scoped.begin() as conn:
        await conn.execute(text("CREATE TABLE data_sources (id VARCHAR PRIMARY KEY, name VARCHAR, type VARCHAR, "
                                "project_id UUID, organization_id UUID, connection_config JSON, is_active BOOLEAN, "
                                "created_at TIMESTAMPTZ DEFAULT now())"))
        await conn.execute(text("CREATE TABLE data_source_access_grants (data_source_id VARCHAR, grantee_type VARCHAR, "
                                "grantee_id VARCHAR)"))
        for table in (SemanticDomain, SemanticDomainSource, CatalogAnnotation, GlossaryTerm, CatalogChange,
                      MasterEntity):
            await conn.run_sync(lambda c, t=table: t.__table__.create(c))
    make = async_sessionmaker(scoped, class_=AsyncSession, expire_on_commit=False)
    try:
        async with make() as session:
            session.info["engine"] = scoped
            yield session
    finally:
        async with engine.begin() as conn:
            await conn.execute(text(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE'))
        await engine.dispose()


@pytest.mark.asyncio
async def test_a_domain_is_one_row_whatever_the_spelling_and_renames_follow_it(db):
    from sqlalchemy import text

    from src.modules.semantic_domains import registry

    assert await registry.resolve(db, ORG, "  Supply   chain ", USER) == "Supply chain"
    assert await registry.resolve(db, ORG, "supply CHAIN", USER) == "Supply chain"
    assert await registry.resolve(db, ORG, "", USER) is None
    assert await registry.resolve(db, uuid.uuid4(), "supply chain", USER) == "supply chain"  # another organization
    await db.execute(text("INSERT INTO catalog_annotations (id, organization_id, asset_kind, asset_ref, domain, tags, "
                          "terms) VALUES (gen_random_uuid(), :o, 'table', 'ds:a', 'supply chain', '[]', '[]')"),
                     {"o": ORG})
    await db.execute(text("INSERT INTO catalog_annotations (id, organization_id, asset_kind, asset_ref, domain, tags, "
                          "terms) VALUES (gen_random_uuid(), :o, 'table', 'ds:b', 'Legacy ops', '[]', '[]')"),
                     {"o": ORG})

    seen = {d["name"]: d for d in await registry.overview(db, ORG)}
    assert seen["Supply chain"]["assets"] == 1 and seen["Supply chain"]["id"]
    assert seen["Legacy ops"]["id"] is None  # filed before domains were one kind: listed, no row yet

    await registry.rename_references(db, ORG, "Supply chain", "Operations")
    assert (await db.execute(text("SELECT domain FROM catalog_annotations WHERE asset_ref = 'ds:a'"))).scalar() == \
        "Operations"
    await registry.rename_references(db, ORG, "Operations", None)
    assert (await db.execute(text("SELECT domain FROM catalog_annotations WHERE asset_ref = 'ds:a'"))).scalar() is None


@pytest.mark.asyncio
async def test_one_golden_record_per_name_and_domains_stay_in_the_organization(db):
    from ee.modules.master_data import service
    from ee.modules.master_data.models import MasterEntity
    from src.modules.semantic_domains import registry

    await registry.resolve(db, ORG, "Sales", USER)
    sales = await registry.find(db, ORG, "sales")
    customer = MasterEntity(organization_id=ORG, name="Customer", domain_id=sales.id)
    db.add(customer)
    await db.flush()

    assert (await service.same_name(db, ORG, " customer ")).id == customer.id
    assert await service.same_name(db, ORG, "Customer", except_id=customer.id) is None
    assert await service.same_name(db, uuid.uuid4(), "Customer") is None
    assert (await service.domain_of(db, ORG, sales.id)).name == "Sales"
    assert await service.domain_of(db, uuid.uuid4(), sales.id) is None
    assert next(d for d in await registry.overview(db, ORG) if d["name"] == "Sales")["entities"] == 1


@pytest.mark.asyncio
async def test_the_same_database_is_found_once_per_organization(db):
    import json

    from sqlalchemy import text

    from src.modules.data.services import connection_identity as ci

    project = uuid.uuid4()
    stored = {"type": "postgres", "host": "DB.example.com", "database": "Sales", "username": "Reader"}
    await db.execute(text("INSERT INTO data_sources (id, name, type, project_id, organization_id, connection_config, "
                          "is_active) VALUES ('ds-1', 'Sales DB', 'database', :p, :o, :c, true)"),
                     {"p": project, "o": ORG, "c": json.dumps(json.dumps(stored))})  # stored as a JSON string

    asked = {"type": "postgresql", "host": "db.example.com", "port": 5432, "database": "sales", "username": "reader"}
    found = await ci.same_connection(db, ORG, asked)
    assert found == {"id": "ds-1", "name": "Sales DB", "project_id": str(project)}
    assert await ci.same_connection(db, ORG, {**asked, "username": "writer"}) is None
    assert await ci.same_connection(db, uuid.uuid4(), asked) is None
    assert await ci.in_project(db, "ds-1", project)
    other = uuid.uuid4()
    assert not await ci.in_project(db, "ds-1", other)
    await db.execute(text("INSERT INTO data_source_access_grants VALUES ('ds-1', 'project', :p)"), {"p": str(other)})
    assert await ci.in_project(db, "ds-1", other)


def test_what_names_a_database():
    from src.modules.data.services.connection_identity import identity

    assert identity({"type": "mysql", "host": "127.0.0.1", "database": "Shop", "username": "app"}) == \
        ("mysql", "localhost", "3306", "shop", "app")
    assert identity({"type": "mariadb", "host": "localhost", "port": "3306", "database": "shop", "username": "APP"}) == \
        ("mysql", "localhost", "3306", "shop", "app")
    assert identity({"type": "snowflake", "account": "XY123", "database": "DW", "username": "u"})[1] == "xy123"
    assert identity({"type": "postgresql"}) is None  # nothing to compare: never blocks a connection
    assert identity("not json") is None and identity(None) is None


@pytest.mark.asyncio
async def test_the_migration_files_free_text_domains_and_shares_certified_definitions(db):
    from alembic.operations import Operations
    from alembic.runtime.migration import MigrationContext
    from sqlalchemy import text

    await db.execute(text("ALTER TABLE master_entities DROP COLUMN domain_id"))
    await db.execute(text("CREATE TABLE semantic_metrics (id VARCHAR, project_id UUID, certified BOOLEAN)"))
    await db.execute(text("CREATE TABLE semantic_dimensions (id VARCHAR, project_id UUID, certified BOOLEAN)"))
    p = uuid.uuid4()
    await db.execute(text("INSERT INTO semantic_metrics VALUES ('m1', :p, true), ('m2', :p, false)"), {"p": p})
    await db.execute(text("INSERT INTO semantic_dimensions VALUES ('d1', :p, true)"), {"p": p})
    await db.execute(text("INSERT INTO semantic_domains (id, organization_id, name, created_by) "
                          "VALUES (gen_random_uuid(), :o, 'Finance', :u)"), {"o": ORG, "u": USER})
    for ref, domain in (("a", "finance"), ("b", " Marketing  team"), ("c", "marketing team")):
        await db.execute(text("INSERT INTO catalog_annotations (id, organization_id, asset_kind, asset_ref, domain, "
                              "tags, terms, updated_by) VALUES (gen_random_uuid(), :o, 'table', :r, :d, '[]', '[]', :u)"),
                         {"o": ORG, "r": ref, "d": domain, "u": USER})
    await db.execute(text("INSERT INTO glossary_terms (id, organization_id, name, domain, synonyms, status) "
                          "VALUES (gen_random_uuid(), :o, 'Churn', 'Customer care', '[]', 'draft')"), {"o": ORG})
    await db.commit()

    path = pathlib.Path(__file__).parents[2] / "alembic" / "versions" / "2027_02_11_one_domain_kind.py"
    spec = importlib.util.spec_from_file_location("one_domain_kind", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)

    def run(sync_conn):
        with Operations.context(MigrationContext.configure(sync_conn)):
            migration.upgrade()
            migration.upgrade()  # running twice changes nothing more

    async with db.info["engine"].begin() as conn:
        await conn.run_sync(run)

    names = (await db.execute(text("SELECT name FROM semantic_domains WHERE organization_id = :o ORDER BY name"),
                              {"o": ORG})).scalars().all()
    assert names == ["Customer care", "Finance", "Marketing team"]
    filed = dict((await db.execute(text("SELECT asset_ref, domain FROM catalog_annotations"))).all())
    assert filed == {"a": "Finance", "b": "Marketing team", "c": "Marketing team"}
    assert (await db.execute(text("SELECT count(*) FROM semantic_metrics WHERE project_id IS NULL"))).scalar() == 1
    assert (await db.execute(text("SELECT project_id FROM semantic_dimensions"))).scalar() is None
    assert (await db.execute(text("SELECT to_regclass('ix_master_entities_domain_id')"))).scalar() is not None


@pytest.mark.asyncio
async def test_connecting_a_database_the_organization_has_offers_the_existing_connection(db, monkeypatch):
    import json

    from fastapi import HTTPException
    from sqlalchemy import text
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

    import src.db.session
    from src.modules.data import router

    home, other = uuid.uuid4(), uuid.uuid4()
    await db.execute(text("CREATE TABLE projects (id UUID PRIMARY KEY, organization_id UUID)"))
    await db.execute(text("INSERT INTO projects VALUES (:a, :o), (:b, :o)"), {"a": home, "b": other, "o": ORG})
    await db.execute(text("INSERT INTO data_sources (id, name, type, project_id, organization_id, connection_config, "
                          "is_active) VALUES ('ds-1', 'Sales DB', 'database', :p, :o, :c, true)"),
                     {"p": home, "o": ORG, "c": json.dumps({"type": "mysql", "host": "h", "database": "d",
                                                            "username": "u"})})
    await db.commit()
    monkeypatch.setattr(src.db.session, "async_session",
                        async_sessionmaker(db.info["engine"], class_=AsyncSession, expire_on_commit=False))
    allowed = {"share": True}

    async def permission(_db, _user, _id, _perm, **_):
        if not allowed["share"]:
            raise HTTPException(status_code=403)

    monkeypatch.setattr(router, "_require_data_source_permission", permission)
    asked = {"type": "mysql", "host": "H", "port": 3306, "database": "D", "username": "U"}

    async def answer(project):
        with pytest.raises(HTTPException) as caught:
            await router._offer_existing_connection(str(USER), str(project), asked)
        assert caught.value.status_code == 409
        return caught.value.detail

    there = await answer(other)
    assert there["error"] == "already_connected" and there["data_source_id"] == "ds-1"
    assert there["can_share"] and not there["in_project"] and "Use that connection here" in there["message"]
    allowed["share"] = False
    assert "Ask its owner" in (await answer(other))["message"]
    here = await answer(home)
    assert here["in_project"] and not here["can_share"] and "in this project" in here["message"]
    # A different database goes ahead.
    await router._offer_existing_connection(str(USER), str(other), {**asked, "database": "other"})

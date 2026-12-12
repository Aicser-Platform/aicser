"""Channels count the organization's people as its Members page does: an active organization role. Someone with a
role on one project only (that project's guest) isn't in the people list, can't be added and isn't put in #all."""
import uuid

import pytest
from sqlalchemy import text

from ee.modules.channels import service as S
from src.db.session import async_session

# Both tests use the app's pooled engine: one event loop for the module, as tests/integration does.
pytestmark = pytest.mark.asyncio(loop_scope="session")


@pytest.fixture(autouse=True)
async def _fresh_pool():
    # Connections an earlier module opened belong to its event loop: start each test on new ones.
    from src.db.session import async_engine

    await async_engine.dispose()
    yield


async def _role(db, name: str) -> str:
    found = (await db.execute(text("SELECT id FROM roles WHERE name = :n"), {"n": name})).scalar()
    if found is None:  # an unseeded test database: make the role this check reads
        scope = (await db.execute(text("SELECT udt_name FROM information_schema.columns "
                                       "WHERE table_name = 'roles' AND column_name = 'scope'"))).scalar()
        found = (await db.execute(text(f"INSERT INTO roles (name, display_name, scope) VALUES (:n, :n, CAST(:s AS {scope})) "
                                       "RETURNING id"), {"n": name, "s": "project" if name.startswith("project") else "organization"})).scalar()
    return str(found)


async def test_a_project_guest_is_not_one_of_the_organizations_people():
    org, member, guest = (str(uuid.uuid4()) for _ in range(3))
    tag = uuid.uuid4().hex[:8]
    async with async_session() as db:
        await db.execute(text("INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), :n, :n)"),
                         {"o": org, "n": f"people-{tag}"})
        for uid, who in ((member, "member"), (guest, "guest")):
            await db.execute(text("INSERT INTO users (id, email, username) VALUES (CAST(:u AS uuid), :e, :e)"),
                             {"u": uid, "e": f"{who}-{tag}@example.com"})
        await db.execute(text("INSERT INTO user_roles (user_id, role_id, organization_id) VALUES "
                              "(CAST(:m AS uuid), CAST(:mr AS uuid), CAST(:o AS uuid)), "
                              "(CAST(:g AS uuid), CAST(:gr AS uuid), CAST(:o AS uuid))"),
                         {"m": member, "mr": await _role(db, "org_member"), "g": guest,
                          "gr": await _role(db, "project_viewer"), "o": org})
        await db.commit()
    try:
        people = {p["id"] for p in (await S.directory(org))["people"]}
        assert member in people and guest not in people
        async with async_session() as db:
            assert await S._org_members(db, org, [member, guest]) == [member]
    finally:
        async with async_session() as db:
            await db.execute(text("DELETE FROM user_roles WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
            await db.execute(text("DELETE FROM users WHERE id IN (CAST(:m AS uuid), CAST(:g AS uuid))"),
                             {"m": member, "g": guest})
            await db.execute(text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"), {"o": org})
            await db.commit()


async def test_removing_someone_from_the_organization_ends_their_project_roles_there(monkeypatch):
    """They were left on a project after being removed, so they still opened it and showed up in channels."""
    from src.modules.organizations import service as orgs

    async def no_sign_ins(*_):
        return None

    monkeypatch.setattr(orgs, "offboard_sign_ins", no_sign_ins)
    org, project, person = (str(uuid.uuid4()) for _ in range(3))
    tag = uuid.uuid4().hex[:8]
    async with async_session() as db:
        await db.execute(text("INSERT INTO organizations (id, name, slug) VALUES (CAST(:o AS uuid), :n, :n)"),
                         {"o": org, "n": f"leave-{tag}"})
        await db.execute(text("INSERT INTO projects (id, organization_id, name) VALUES (CAST(:p AS uuid), CAST(:o AS uuid), 'P')"),
                         {"p": project, "o": org})
        await db.execute(text("INSERT INTO users (id, email, username) VALUES (CAST(:u AS uuid), :e, :e)"),
                         {"u": person, "e": f"leaver-{tag}@example.com"})
        await db.execute(text("INSERT INTO user_roles (user_id, role_id, organization_id, project_id) VALUES "
                              "(CAST(:u AS uuid), CAST(:mr AS uuid), CAST(:o AS uuid), NULL), "
                              "(CAST(:u AS uuid), CAST(:pr AS uuid), CAST(:o AS uuid), CAST(:p AS uuid))"),
                         {"u": person, "mr": await _role(db, "org_member"), "pr": await _role(db, "project_editor"),
                          "o": org, "p": project})
        await db.commit()
    try:
        assert await orgs.OrganizationService.remove_member(org, person) is True
        async with async_session() as db:
            left = (await db.execute(text("SELECT count(*) FROM user_roles WHERE user_id = CAST(:u AS uuid) "
                                          "AND is_active AND NOT is_deleted"), {"u": person})).scalar()
        assert left == 0
        assert await orgs.OrganizationService.remove_member(org, person) is False  # nothing left to remove
    finally:
        async with async_session() as db:
            await db.execute(text("DELETE FROM user_roles WHERE user_id = CAST(:u AS uuid)"), {"u": person})
            await db.execute(text("DELETE FROM projects WHERE id = CAST(:p AS uuid)"), {"p": project})
            await db.execute(text("DELETE FROM users WHERE id = CAST(:u AS uuid)"), {"u": person})
            await db.execute(text("DELETE FROM organizations WHERE id = CAST(:o AS uuid)"), {"o": org})
            await db.commit()

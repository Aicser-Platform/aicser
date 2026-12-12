"""Row-level security group 3 (alembic 2027_01_20_tenant_rls_3): conversations follow their project's organization
or the people in them, messages follow their conversation, Office files reach the people they're shared with."""

import json
import uuid

import pytest
import sqlalchemy as sa

from tests.core.test_tenant_rls import URL, pytestmark, world  # noqa: F401 - the same database and role


async def _owner_insert(statements):
    from sqlalchemy.ext.asyncio import create_async_engine
    from sqlalchemy.pool import NullPool

    owner = create_async_engine(URL, poolclass=NullPool)
    async with owner.begin() as c:
        for sql, params in statements:
            await c.execute(sa.text(sql), params)
    await owner.dispose()


async def _ids(app, table, ids):
    async with app.connect() as c:
        rows = (await c.execute(sa.text(f"SELECT id FROM {table} WHERE id = ANY(:ids)"), {"ids": list(ids)})).all()
    return {str(r[0]) for r in rows}


@pytest.mark.asyncio
async def test_conversations_and_messages_stay_in_their_organization_or_with_their_people(world):
    from src.core import tenant_scope

    app, _ids_unused, (a, b, ua, ub), _ = world
    pa, pb = str(uuid.uuid4()), str(uuid.uuid4())
    mine, theirs, shared = (str(uuid.uuid4()) for _ in range(3))
    msg_mine, msg_theirs = str(uuid.uuid4()), str(uuid.uuid4())
    meta = lambda owner, shared_with=(): json.dumps({"user_id": owner, "visibility": "private", "shared_with": list(shared_with)})
    await _owner_insert([
        ("INSERT INTO projects (id, name, organization_id) VALUES (:p, 'rls a', :o)", {"p": pa, "o": a}),
        ("INSERT INTO projects (id, name, organization_id) VALUES (:p, 'rls b', :o)", {"p": pb, "o": b}),
        ("INSERT INTO conversation (id, project_id, title, json_metadata) VALUES (:i, :p, 'a', :m)",
         {"i": mine, "p": pa, "m": meta(ua)}),
        ("INSERT INTO conversation (id, project_id, title, json_metadata) VALUES (:i, :p, 'b', :m)",
         {"i": theirs, "p": pb, "m": meta(ub)}),
        # In b's project, but shared with ua by name.
        ("INSERT INTO conversation (id, project_id, title, json_metadata) VALUES (:i, :p, 'shared', :m)",
         {"i": shared, "p": pb, "m": meta(ub, [ua])}),
        ("INSERT INTO message (id, conversation_id, query) VALUES (:i, :c, 'hi')", {"i": msg_mine, "c": mine}),
        ("INSERT INTO message (id, conversation_id, query) VALUES (:i, :c, 'hi')", {"i": msg_theirs, "c": theirs}),
    ])
    tenant_scope.set_person(ua)
    assert await _ids(app, "conversation", [mine, theirs, shared]) == {mine, shared}
    assert await _ids(app, "message", [msg_mine, msg_theirs]) == {msg_mine}
    tenant_scope.set_person(ub)
    assert await _ids(app, "conversation", [mine, theirs, shared]) == {theirs, shared}
    with tenant_scope.system("test"):
        assert await _ids(app, "message", [msg_mine, msg_theirs]) == {msg_mine, msg_theirs}
    await _owner_insert([
        ("DELETE FROM message WHERE id IN (:a, :b)", {"a": msg_mine, "b": msg_theirs}),
        ("DELETE FROM conversation WHERE project_id IN (:a, :b)", {"a": pa, "b": pb}),
        ("DELETE FROM projects WHERE id IN (:a, :b)", {"a": pa, "b": pb}),
    ])


@pytest.mark.asyncio
async def test_office_files_reach_who_they_are_shared_with_and_no_one_else(world):
    from src.core import tenant_scope

    app, _ids_unused, (a, b, ua, ub), _ = world
    private, to_ua, public = (str(uuid.uuid4()) for _ in range(3))
    await _owner_insert([
        *[("INSERT INTO office_files (id, organization_id, user_id, title, kind) VALUES (:i, :o, :u, 'f', 'document')",
           {"i": f, "o": b, "u": ub}) for f in (private, to_ua, public)],
        ("INSERT INTO office_file_shares (id, file_id, organization_id, target, person_id, role, status, requested_by) "
         "VALUES (:i, :f, :o, 'person', :p, 'view', 'active', :p2)", {"i": str(uuid.uuid4()), "f": to_ua, "o": b, "p": ua, "p2": ub}),
        ("INSERT INTO office_file_shares (id, file_id, organization_id, target, link_access, role, status, requested_by) "
         "VALUES (:i, :f, :o, 'link', 'public', 'view', 'active', :p2)", {"i": str(uuid.uuid4()), "f": public, "o": b, "p2": ub}),
    ])
    tenant_scope.set_person(ua)
    assert await _ids(app, "office_files", [private, to_ua, public]) == {to_ua, public}
    tenant_scope.set_person(ub)
    assert await _ids(app, "office_files", [private, to_ua, public]) == {private, to_ua, public}
    await _owner_insert([
        ("DELETE FROM office_file_shares WHERE file_id IN (:a, :b, :c)", {"a": private, "b": to_ua, "c": public}),
        ("DELETE FROM office_files WHERE id IN (:a, :b, :c)", {"a": private, "b": to_ua, "c": public}),
    ])

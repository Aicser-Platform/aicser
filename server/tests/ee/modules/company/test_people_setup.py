"""Getting people into place: what the directory sends, adding many at once (preview first), and one checklist
for setting up the organization, read from its records."""

from __future__ import annotations

import types

import pytest

from src.modules.company import people_setup as PS
from src.modules.organizations import scim

EXT = scim.ENTERPRISE_SCHEMA


def test_the_directory_sends_title_department_and_manager_in_either_shape():
    full = {"title": "Buyer", EXT: {"department": "Purchasing", "manager": {"value": "okta-42"}}}
    assert scim.directory_placement(full) == {"title": "Buyer", "department": "Purchasing", "manager": "okta-42"}
    patch = {f"{EXT.lower()}:department": "Sales", "title": "Rep"}  # PATCH paths arrive lower-cased
    assert scim.directory_placement(patch) == {"title": "Rep", "department": "Sales"}
    assert scim.directory_placement({"name": {"givenName": "A"}}) == {}


def test_scim_answers_with_what_the_directory_set():
    user = types.SimpleNamespace(id="u1", email="a@x.co", username="a", first_name="A", last_name="B")
    link = types.SimpleNamespace(external_id="e1", active=True, attributes={"title": "Buyer", "department": "Purchasing", "manager": "m1"})
    out = scim.user_resource(user, link, "https://x/scim/v2")
    assert out["title"] == "Buyer" and out[EXT] == {"department": "Purchasing", "manager": {"value": "m1"}}
    assert EXT in out["schemas"]


def test_roles_and_columns_are_read_the_way_people_write_them():
    assert PS.role_name("") == "org_member" and PS.role_name("Admin") == "org_admin" and PS.role_name("viewer") == "org_viewer"
    assert PS.role_name("org_owner") is None and PS.role_name("boss") is None
    row = PS._row({"E-mail": " Dara@Shop.KH ", "Job title": "Buyer", "Team": "Purchasing", "Reports to": "Sok@Shop.kh"})
    assert row == {"email": "dara@shop.kh", "name": "", "role": "", "department": "Purchasing", "title": "Buyer", "manager": "sok@shop.kh"}


class _Session:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False


@pytest.fixture
def org(monkeypatch):
    async def departments(db, o):
        return {"sales": {"id": "d-sales", "name": "Sales"}}

    async def members(db, o):
        return {"owner@shop.kh": "u-owner", "sok@shop.kh": "u-sok"}

    async def invited(db, o):
        return {"pending@shop.kh"}

    async def directory(db, o):
        return {"u-sok": {"department": "Sales"}}

    monkeypatch.setattr(PS, "async_session", lambda: _Session())
    monkeypatch.setattr(PS, "_departments", departments)
    monkeypatch.setattr(PS, "_members_by_email", members)
    monkeypatch.setattr(PS, "_invited", invited)
    monkeypatch.setattr(PS, "directory_fields", directory)


@pytest.mark.asyncio
async def test_the_preview_says_what_each_row_would_do(org):
    rows = [{"email": "new@shop.kh", "department": "sales", "manager": "sok@shop.kh"},
            {"email": "sok@shop.kh", "title": "Lead", "department": "Sales"},
            {"email": "pending@shop.kh"},
            {"email": "bad"}, {"email": "new@shop.kh"},
            {"email": "x@shop.kh", "role": "boss", "department": "Marketing", "manager": "ghost@shop.kh"}]
    out = await PS.plan("o", rows, create_departments=False)
    actions = [r["action"] for r in out["rows"]]
    assert actions == ["invite", "place", "already_invited", "error", "error", "error"]
    assert out["rows"][0]["department_id"] == "d-sales"  # matched whatever the case
    assert out["rows"][1]["directory_managed"] == ["department"]  # the directory's to change
    assert out["rows"][4]["problems"] == ["duplicate"]
    assert set(out["rows"][5]["problems"]) == {"role", "department", "manager"}
    assert out["counts"] == {"invite": 1, "already_invited": 1, "place": 1, "error": 3}


@pytest.mark.asyncio
async def test_missing_departments_can_be_created_and_managers_can_be_in_the_same_file(org):
    rows = [{"email": "a@shop.kh", "department": "Marketing"}, {"email": "b@shop.kh", "department": "marketing", "manager": "a@shop.kh"}]
    out = await PS.plan("o", rows, create_departments=True)
    assert [r["action"] for r in out["rows"]] == ["invite", "invite"] and out["new_departments"] == ["Marketing"]
    with pytest.raises(PS.ImportError_):
        await PS.plan("o", [{"email": f"p{i}@x.co"} for i in range(PS.MAX_ROWS + 1)], create_departments=False)


@pytest.mark.asyncio
async def test_the_checklist_is_read_from_the_records(monkeypatch):
    numbers = {"user_roles": 4, "organization_invitations": 0, "scim_tokens": 0, "head_user_id IS NULL": 1,
               "department_function IS NOT NULL AND NOT is_deleted\"": 3, "company_people": 4, "is_default\"": 2,
               "parent_department_id IS NULL": 0, "status = 'published'\"": 1, "j.agent_id IS NULL": 0, "company_setups": 1}

    async def count(db, sql, o):
        for needle, n in numbers.items():
            if needle.strip('"') in sql:
                return n
        return 0

    async def profile(o):
        return {"completeness": {"filled": 8, "of": 8, "missing": []}}

    async def country(o):
        return {"profile": {"country": "KH"}}

    monkeypatch.setattr(PS, "async_session", lambda: _Session())
    monkeypatch.setattr(PS, "_count", count)
    from src.modules.organizations import company_context, country as C
    monkeypatch.setattr(company_context, "get", profile)
    monkeypatch.setattr(C, "profile", country)
    out = await PS.checklist("o")
    steps = {s["key"]: s for s in out["steps"]}
    assert steps["profile"]["done"] and steps["country"]["done"] and steps["people"]["done"]
    assert not steps["departments"]["done"] and steps["departments"]["without_head"] == 1  # one department has no head
    assert steps["directory"]["optional"] and not steps["directory"]["done"]
    assert not out["complete"] and out["of"] == 5


@pytest.mark.asyncio
async def test_what_the_directory_sets_cant_be_changed_here(monkeypatch):
    from src.modules.company import service as S

    async def managed(o, u):
        return ["department", "title"]

    monkeypatch.setattr(PS, "directory_managed", managed)
    with pytest.raises(S.CompanyError) as refused:
        await S.place_person("00000000-0000-0000-0000-000000000001", "00000000-0000-0000-0000-000000000002", {"title": "Boss"})
    assert refused.value.status == 409 and "directory" in str(refused.value)

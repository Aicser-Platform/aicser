"""Who may choose which model: everyone (default), admins, chosen roles, off, optionally only in some projects."""

import pytest

from ee.modules.ai.services import model_access as MA

P1 = "11111111-1111-1111-1111-111111111111"
P2 = "22222222-2222-2222-2222-222222222222"
ORG = "33333333-3333-3333-3333-333333333333"
USER = "44444444-4444-4444-4444-444444444444"


@pytest.fixture(autouse=True)
def _clean():
    MA._reset_for_tests()
    yield
    MA._reset_for_tests()


def test_rules_are_kept_tidy():
    rules = MA.normalise({"models": {
        "a": {"who": "everyone"},  # the default: not kept
        "b": {"who": "roles", "roles": []},  # roles with none chosen: admins only
        "c": {"who": "nonsense", "projects": [P1, "not-a-project"]},
        "d": {"who": "off"},
    }})
    assert rules == {"b": {"who": "admins"}, "c": {"who": "everyone", "projects": [P1]}, "d": {"who": "off"}}


@pytest.mark.parametrize("rule,admin,roles,project,ok", [
    (None, False, set(), None, True),
    ({"who": "off"}, True, set(), None, False),
    ({"who": "admins"}, False, {"analyst"}, None, False),
    ({"who": "admins"}, True, set(), None, True),
    ({"who": "roles", "roles": ["analyst"]}, False, {"analyst"}, None, True),
    ({"who": "roles", "roles": ["analyst"]}, False, {"viewer"}, None, False),
    ({"who": "everyone", "projects": [P1]}, False, set(), P1, True),
    ({"who": "everyone", "projects": [P1]}, True, set(), P2, False),  # a project limit holds for admins too
])
def test_who_may_choose(rule, admin, roles, project, ok):
    assert MA.allowed(rule, is_admin=admin, roles=roles, project_id=project) is ok


@pytest.mark.asyncio
async def test_the_menu_and_requests_follow_the_rules(monkeypatch):
    async def rules(org):
        return {"byok_private": {"who": "admins"}, "runtime_gpu": {"who": "off"}}

    async def member(uid, org):
        return False, {"member"}

    monkeypatch.setattr(MA, "rules_for", rules)
    monkeypatch.setattr(MA, "person", member)
    menu = [{"id": "byok_private"}, {"id": "runtime_gpu"}, {"id": "gpt-x"}]
    shown = await MA.filter_models(menu, user_id=USER, organization_id=ORG, project_id=None)
    assert [m["id"] for m in shown] == ["gpt-x"]
    assert await MA.may_use("byok_private", user_id=USER, organization_id=ORG, project_id=None) is False
    assert await MA.may_use("auto", user_id=USER, organization_id=ORG, project_id=None) is True
    assert await MA.may_use(None, user_id=USER, organization_id=ORG, project_id=None) is True


@pytest.mark.asyncio
async def test_no_organization_means_no_rules():
    assert await MA.rules_for(None) == {}
    assert await MA.filter_models([{"id": "x"}], user_id=None, organization_id=None, project_id=None) == [{"id": "x"}]

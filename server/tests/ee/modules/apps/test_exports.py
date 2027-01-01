"""Downloading an app's records follows its own rules: your records for anyone who can open it (unless switched off),
all records for its admins, or for anyone once another admin approves, once; every download is audited."""

import uuid
from types import SimpleNamespace

import pytest
from sqlalchemy import text

from src.modules.apps import exports as X
from src.modules.apps import policy

ADMIN, OTHER_ADMIN, PERSON = (str(uuid.uuid4()) for _ in range(3))


def _app(**access):
    return SimpleNamespace(id=uuid.uuid4(), organization_id=None, spec={"name": "CRM", "entities": [{"name": "deals"}]},
                           access={"default_role": "viewer", "members": {ADMIN: "admin", OTHER_ADMIN: "admin"}, **access})


def _actor(uid, email=None):
    return policy.Actor(user_id=uid, email=email)


def test_rules_default_to_admins_and_own_records():
    assert policy.export_rules({}) == {"own": True, "all": "admins"}
    assert "exports" not in policy.normalize({})
    assert policy.normalize({"exports": {"all": "approval"}})["exports"] == {"own": True, "all": "approval"}
    with pytest.raises(ValueError):
        policy.normalize({"exports": {"all": "everyone"}})


def test_who_may_download_what():
    app = _app()
    assert X.allowed(app, _actor(ADMIN)) == {"own": True, "all": "yes"}
    # Under the admins-only rule the others ask an admin instead of meeting a closed door.
    assert X.allowed(app, _actor(PERSON)) == {"own": True, "all": "ask"}
    closed = _app(default_role="none")
    assert X.allowed(closed, _actor(PERSON)) == {"own": False, "all": "no"}
    asks = _app(exports={"all": "approval", "own": False})
    assert X.allowed(asks, _actor(ADMIN)) == {"own": False, "all": "ask"}
    assert X.allowed(_app(exports={"all": "off"}), _actor(ADMIN))["all"] == "no"


def test_downloading_records_comes_with_paid_plans():
    from src.modules.pricing.plans import PLAN_CONFIGS, minimum_plan_for_feature

    assert PLAN_CONFIGS["free"]["features"]["data_export"] is False
    assert PLAN_CONFIGS["sandbox"]["features"]["data_export"] is False
    assert all(PLAN_CONFIGS[p]["features"]["data_export"] for p in ("pro", "team", "enterprise"))
    assert minimum_plan_for_feature("data_export") == "pro"


def test_my_records_are_the_ones_i_made_or_own():
    app = _app(rules={"deals": {"read": "all", "write": "all", "owner_field": "owner"}})
    keep = X._mine(app, "deals", _actor(PERSON, "Sam@Example.com"))
    assert keep({"created_by": PERSON})
    assert keep({"created_by": "x", "owner": "sam@example.com "})
    assert not keep({"created_by": "x", "owner": "ann@example.com"})


@pytest.mark.asyncio
async def test_an_approved_request_downloads_once_and_only_for_its_asker(monkeypatch):
    from src.db.session import async_session
    from src.modules.notifications import notices

    sent = []

    async def send(recipients, **kw):
        sent.append((sorted(recipients), kw))
        return len(recipients)

    async def members(org, ids):
        return ids

    monkeypatch.setattr(notices, "send", send)
    monkeypatch.setattr(notices, "org_member_ids", members)
    app = _app(exports={"all": "approval"})
    async with async_session() as db:
        await db.execute(text("INSERT INTO app_definitions (id, name, schema_name, spec, access) "
                              "VALUES (:i, 'CRM', :s, '{}'::jsonb, '{}'::jsonb)"), {"i": app.id, "s": f"app_{app.id.hex[:12]}"})
        await db.commit()
    try:
        asked = await X.ask(app, _actor(PERSON, "sam@example.com"), "deals")
        assert sent[0][0] == sorted([ADMIN, OTHER_ADMIN])
        assert (await X.ask(app, _actor(PERSON), "deals"))["id"] == asked["id"]  # one open request, not two
        assert not await X.spend(app, PERSON, asked["id"], "deals")  # not approved yet
        with pytest.raises(X.ExportError):
            await X.decide(app, _actor(PERSON), asked["id"], True)  # not the asker's to approve
        waiting = await X.requests(app, _actor(ADMIN))
        assert [w["id"] for w in waiting["waiting"]] == [asked["id"]]
        assert (await X.decide(app, _actor(ADMIN), asked["id"], True))["status"] == "approved"
        assert not await X.spend(app, ADMIN, asked["id"], "deals")  # only the asker
        assert not await X.spend(app, PERSON, asked["id"], None)  # only what was asked
        assert await X.spend(app, PERSON, asked["id"], "deals")
        assert not await X.spend(app, PERSON, asked["id"], "deals")  # once
        assert (await X.requests(app, _actor(PERSON)))["mine"][0]["used"] is True
    finally:
        async with async_session() as db:
            await db.execute(text("DELETE FROM app_definitions WHERE id = :i"), {"i": app.id})
            await db.commit()

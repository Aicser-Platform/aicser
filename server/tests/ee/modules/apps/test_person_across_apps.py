"""The person behind a record, across apps: staff fields never stand for the customer, each app's own rules apply,
and the same Telegram ID is the same person."""
from contextlib import asynccontextmanager
from types import SimpleNamespace

import pytest

from src.modules.apps import customer_page as C, policy
from src.modules.apps.spec import parse

SPEC = parse({"name": "CRM", "entities": [
    {"name": "contacts", "title_field": "full_name", "fields": [
        {"name": "full_name", "type": "text"}, {"name": "email", "type": "email"},
        {"name": "owner_email", "type": "email"}, {"name": "telegram_id", "type": "text"}]},
]})


def test_staff_email_fields_are_not_the_customer():
    names = C._emails(SPEC.entity("contacts"))
    assert names == ["email"] and C._telegram(SPEC.entity("contacts")) == ["telegram_id"]


class _Conn:
    def __init__(self, me, log):
        self.me, self.log = me, log

    async def execute(self, stmt, params):
        self.log.append((str(stmt), dict(params)))
        if "WHERE id = :id" in str(stmt):
            return SimpleNamespace(first=lambda: self.me)
        return []


@pytest.mark.asyncio
async def test_own_rules_and_telegram_id_apply_across_apps(monkeypatch):
    log = []
    me = {"id": "00000000-0000-4000-8000-000000000001", "full_name": "Sokha", "email": None, "telegram_id": "42",
          "deleted_at": None}

    @asynccontextmanager
    async def connect():
        yield _Conn(me, log)

    async def engine_of(app):
        return SimpleNamespace(connect=connect)

    async def apps(org):
        return [other]

    async def conversations(*a):
        return []

    monkeypatch.setattr(C.storage, "engine_of", engine_of)
    monkeypatch.setattr(C, "_apps", apps)
    monkeypatch.setattr(C, "_conversations", conversations)
    monkeypatch.setattr(C, "row_dict", lambda r: r)
    app = SimpleNamespace(id="a1", name="CRM", spec=SPEC.model_dump() if hasattr(SPEC, "model_dump") else None,
                          schema_name="app_crm", organization_id="o1", access={"default_role": "viewer"})
    other = SimpleNamespace(id="a2", name="Shop", schema_name="app_shop", organization_id="o1",
                            spec={"name": "Shop", "entities": [{"name": "contacts", "fields": [
                                {"name": "full_name", "type": "text"}, {"name": "telegram_id", "type": "text"}]}]},
                            access={"default_role": "viewer", "rules": {"contacts": {"read": "own"}}})
    monkeypatch.setattr(C, "entity_of", lambda a, e: SPEC.entity(e))
    viewer = policy.Actor(user_id="11111111-2222-4333-8444-555555555555")

    async def may_open(a):
        return viewer

    out = await C.profile(app, "contacts", me["id"], may_open)
    assert out["records"] == []
    sql, params = log[-1]
    assert "telegram_id" in sql and params["tg"] == "42" and "created_by" in sql and params["rule_uid"] == viewer.user_id


def test_a_tax_number_is_one_company_however_it_is_written():
    assert C._tax_key("L001-1234 5678") == C._tax_key("l00112345678") == "L00112345678"

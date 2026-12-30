"""Company briefs research the company only, within the app's monthly limits; the note before a meeting uses only
what the app holds."""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Dict, List

import pytest

from src.core.tool_registry import ToolCaller
from src.modules.apps import ai_fields, crm_brief as B, policy, records as R, suites
from src.modules.apps.records import AppError

CALLER = ToolCaller(user_id="u1", organization_id="o1")


def _app(limits: Dict[str, Any] | None = None) -> Any:
    access = {"default_role": "editor", **({"limits": limits} if limits else {})}
    return SimpleNamespace(id="a1", name="CRM", spec=suites.CRM_SALES, schema_name="app_crm", access=access, storage=None,
                           organization_id="o1", project_id=None)


@pytest.fixture
def world(monkeypatch):
    seen: Dict[str, Any] = {"writes": [], "briefs": 0, "research": [], "prompt": None}
    account = {"id": "ac1", "name": "Angkor Rice", "website": "https://angkorrice.com.kh", "country": "Cambodia",
               "brief": "Exports jasmine rice.", "industry": "Agriculture"}
    contact = {"id": "c1", "full_name": "Dara", "role": "Buyer", "account": "ac1", "phone": "+855 12 345 678"}

    async def get_record(app, entity, rid, actor=None):
        return {"accounts": account, "contacts": contact}[entity]

    async def list_records(app, entity, conditions=None, limit=100, actor=None, sort=None, **_):
        if entity == "accounts":
            return {"records": [], "total": seen["briefs"]}
        if entity == "deals":
            return {"records": [{"title": "Q1 order", "stage": "Proposal Sent", "amount": 5000}], "total": 1}
        return {"records": [], "total": 0}

    async def write_record(app, entity, values, user_id, record_id=None, actor=None, via=None, **_):
        seen["writes"].append((entity, record_id, values))
        return {**account, **values}

    async def research(caller, llm, question, **kw):
        seen["research"].append((question, kw))
        return {"status": "ok", "key_findings": "Angkor Rice exports jasmine rice [1].",
                "sources": [{"n": 1, "title": "About us", "url": "https://angkorrice.com.kh/about"}]}

    async def timeline(app, contact_id, actor, limit=50):
        return {"contact": contact, "timeline": [{"kind": "activity", "title": "Call", "at": "2026-12-01", "meta": {"notes": "Asked for price"}}]}

    class LLM:
        async def generate_completion(self, messages, **kw):
            seen["prompt"] = messages
            return {"success": True, "content": "## Who they are\n- Dara, buyer"}

    async def no_budget(app):
        return False

    async def llm(caller):
        return LLM()

    monkeypatch.setattr(R, "get_record", get_record)
    monkeypatch.setattr(R, "list_records", list_records)
    monkeypatch.setattr(R, "write_record", write_record)
    monkeypatch.setattr(ai_fields, "over_budget", no_budget)
    monkeypatch.setattr(B, "_llm", llm)
    monkeypatch.setattr("src.modules.agent.research.research", research)
    monkeypatch.setattr("src.modules.apps.crm.contact_timeline", timeline)
    return seen


@pytest.mark.asyncio
async def test_a_brief_researches_the_company_and_keeps_it_on_the_record(world):
    out = await B.company_brief(_app(), "ac1", CALLER, None)
    question, kw = world["research"][0]
    assert "Angkor Rice" in question and "angkorrice.com.kh" in question
    assert kw["depth"] == "brief" and kw["connected"] is False and kw["save"] is False
    assert "private individuals" in kw["scope"]
    entity, rid, values = world["writes"][0]
    assert (entity, rid) == ("accounts", "ac1") and "[1] About us" in values["brief"] and values["brief_at"]
    assert out["allowed"] == B.BRIEFS_PER_MONTH


@pytest.mark.asyncio
async def test_briefs_stop_at_the_monthly_number(world):
    world["briefs"] = 3
    with pytest.raises(AppError, match="3 company briefs"):
        await B.company_brief(_app({"briefs_per_month": 3}), "ac1", CALLER, None)
    with pytest.raises(AppError):
        await B.company_brief(_app({"briefs_per_month": 0}), "ac1", CALLER, None)
    assert not world["research"]


@pytest.mark.asyncio
async def test_briefs_stop_at_the_ai_limit(world, monkeypatch):
    async def over(app):
        return True

    monkeypatch.setattr(ai_fields, "over_budget", over)
    with pytest.raises(AppError, match="AI limit"):
        await B.company_brief(_app(), "ac1", CALLER, None)


@pytest.mark.asyncio
async def test_a_viewer_cannot_start_a_brief(world):
    app = _app()
    app.access = {"default_role": "viewer"}
    with pytest.raises(policy.AppForbidden):
        await B.company_brief(app, "ac1", CALLER, policy.Actor(user_id="u2"))


@pytest.mark.asyncio
async def test_meeting_note_uses_only_the_apps_own_records(world):
    out = await B.meeting_note(_app(), "c1", CALLER, None)
    facts = world["prompt"][1]["content"]
    assert "Dara" in facts and "Exports jasmine rice." in facts and "Q1 order" in facts and "Asked for price" in facts
    assert "+855" not in facts  # contact details aren't needed to prepare
    assert not world["research"]
    assert out["note"].startswith("## Who they are") and out["from"] == {"deals": 1, "events": 1, "brief": True}


def test_brief_limit_is_set_per_app():
    assert policy.normalize({"limits": {"briefs_per_month": 5}})["limits"]["briefs_per_month"] == 5
    with pytest.raises(ValueError):
        policy.normalize({"limits": {"briefs_per_month": -1}})

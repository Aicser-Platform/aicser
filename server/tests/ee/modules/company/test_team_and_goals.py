"""The company's assistants as a team: work for a department goes to its lead, the Agent sees the team by department
with each department's goals, and goals are measured or checked in on — never given a made-up number."""

from __future__ import annotations

import types

import pytest

from src.modules.company import objectives as O
from src.modules.company import team as T
from src.modules.organizations import company_context as CC

AGENTS = [
    {"id": "a1", "name": "Ledger", "about": "Books", "department_id": "d-fin", "department": "Finance", "title": "Bookkeeper",
     "responsibilities": "Posts invoices and bills.", "lead": False},
    {"id": "a2", "name": "CFO desk", "about": "", "department_id": "d-fin", "department": "Finance", "title": "Finance lead",
     "responsibilities": "Runs finance work.", "lead": True},
    {"id": "a3", "name": "Storyboard", "about": "Video", "department_id": "d-mkt", "department": "Marketing", "title": "Video producer",
     "responsibilities": None, "lead": False},
    {"id": "a4", "name": "Helper", "about": "General help", "department_id": None, "department": None, "title": None,
     "responsibilities": None, "lead": False},
]


def test_a_departments_work_goes_to_its_lead_or_its_only_assistant():
    assert T.lead_of(AGENTS, "finance")["id"] == "a2"
    assert T.lead_of(AGENTS, "d-fin")["id"] == "a2"
    assert T.lead_of(AGENTS, "Marketing")["id"] == "a3"  # the only one there
    assert T.lead_of(AGENTS, "market")["id"] == "a3"  # part of the name
    assert T.lead_of(AGENTS, "Legal") is None and T.lead_of(AGENTS, "") is None


def test_two_assistants_and_no_lead_means_no_guess():
    two = [{**a, "lead": False} for a in AGENTS[:2]]
    assert T.lead_of(two, "Finance") is None


def test_teammates_are_the_same_departments_other_assistants():
    assert [a["id"] for a in T.teammates(AGENTS, "a2")] == ["a1"]
    assert T.teammates(AGENTS, "a4") == []


@pytest.mark.asyncio
async def test_the_agent_sees_the_team_by_department_with_goals(monkeypatch):
    async def brief(org, deps, per_department=3):
        return {"d-fin": ["Close the books in 5 days; due 2027-01-31; on track (goal id g1)"]}

    monkeypatch.setattr(O, "brief", brief)
    lines = await T.prompt_lines("org", AGENTS)
    text = "\n".join(lines)
    assert "Finance:" in text and "CFO desk, Finance lead: Runs finance work. (leads)" in text
    # The lead is listed first in its department.
    assert text.index("CFO desk") < text.index("Ledger")
    assert "goal: Close the books in 5 days" in text and "Not in a department:" in text


@pytest.mark.asyncio
async def test_a_lead_is_told_its_own_team_first(monkeypatch):
    async def brief(org, deps, per_department=3):
        return {}

    monkeypatch.setattr(O, "brief", brief)
    lines = await T.prompt_lines("org", AGENTS, me="a2")
    assert lines[0].startswith("- You lead the Finance's assistants") and "Ledger, Bookkeeper" in lines[0]
    assert "CFO desk" not in lines[1]  # not listed as someone to ask


def test_a_measured_goal_names_a_metric_a_direction_and_a_number():
    assert O._metric(None) is None
    assert O._metric({"data_source_id": "ds", "metric": "revenue", "op": "gte", "target": "100"}) == {
        "data_source_id": "ds", "metric": "revenue", "op": "gte", "target": 100.0}
    for bad in ({"metric": "revenue", "op": "gte", "target": 1}, {"data_source_id": "ds", "metric": "m", "op": "eq", "target": 1},
                {"data_source_id": "ds", "metric": "m", "op": "lte", "target": "lots"}):
        with pytest.raises(O.CompanyError):
            O._metric(bad)


def test_due_dates_are_dates():
    assert O._due("2027-03-31").isoformat() == "2027-03-31" and O._due("") is None
    with pytest.raises(O.CompanyError):
        O._due("next quarter")


def test_priorities_keep_their_keys_and_older_ones_get_one_from_their_title():
    out = CC.clean({"priorities": [{"title": "Grow members", "key": "abc12345"}, {"title": "Open Siem Reap"},
                                   {"title": "Bad key", "key": "NOT OK!"}]})
    keys = [p["key"] for p in out["priorities"]]
    assert keys[0] == "abc12345" and len(keys[1]) == 8 and keys[2] != "NOT OK!"
    old = CC.with_keys([{"title": "Grow members"}])
    assert old[0]["key"] == CC.with_keys([{"title": "Grow members"}])[0]["key"]  # the same every time it's read


@pytest.mark.asyncio
async def test_a_check_in_needs_a_status_and_a_reason():
    with pytest.raises(O.CompanyError):
        await O.check_in("org", "00000000-0000-0000-0000-000000000001", status="great", note="x", by_user_id="u")
    with pytest.raises(O.CompanyError):
        await O.check_in("org", "00000000-0000-0000-0000-000000000001", status="on_track", note="  ", by_user_id="u")


def test_a_goal_reads_back_the_way_it_was_set():
    row = types.SimpleNamespace(id="g1", department_id="d1", priority_key="abc12345", title="Close books in 5 days",
                                measure="days to close", due=O._due("2027-01-31"), owner_user_id="u1", agent_id=None,
                                metric=None, status="on_track", last_check_in={"note": "Day 3", "by_user_id": "u1"},
                                updated_at=None)
    out = O.to_dict(row)
    assert out["due"] == "2027-01-31" and out["agent_id"] is None and out["last_check_in"]["note"] == "Day 3"


def test_ask_agent_takes_a_department_or_an_agent():
    from src.modules.agent import tools

    spec = next(t for t in tools.RUNTIME_TOOLS if t["function"]["name"] == "ask_agent")["function"]
    assert spec["parameters"]["required"] == ["request"]
    assert {"agent", "department", "objective"} <= set(spec["parameters"]["properties"])

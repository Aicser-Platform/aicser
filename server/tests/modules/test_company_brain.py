"""Unit tests for Company Brain (cross-functional missions & closed-loop learnings)."""

from __future__ import annotations

import uuid
from unittest.mock import AsyncMock, MagicMock

import pytest

from ee.modules.company import brain
from ee.modules.company.models import CompanyAssignment, CompanyLearning, CompanyMission
from ee.modules.company.service import CompanyError
from ee.modules.company import tool_policy as company_tool_policy


def test_company_brain_routes_are_decided_in_tool_policy():
    expected = {
        "company.get_brain",
        "company.list_missions",
        "company.create_mission",
        "company.update_mission",
        "company.list_learnings",
        "company.record_learning",
        "company.harvest_learnings",
    }
    assert expected.issubset(set(company_tool_policy.ROUTES.keys()))


@pytest.mark.asyncio
async def test_create_mission_validates_and_serializes():
    org_id = str(uuid.uuid4())
    user_id = str(uuid.uuid4())
    dept_a = str(uuid.uuid4())
    agent_1 = str(uuid.uuid4())

    db = AsyncMock()
    db.add = MagicMock()

    async def _refresh(obj):
        obj.id = uuid.uuid4()

    db.refresh = AsyncMock(side_effect=_refresh)

    out = await brain.create_mission(
        org_id,
        user_id,
        title="Cut Q4 enterprise churn by 15%",
        brief="Combine CS + Finance + Analytics agents to intervene early.",
        department_ids=[dept_a, dept_a],
        agent_ids=[agent_1],
        budget_credits=250.0,
        db=db,
    )
    assert out["title"] == "Cut Q4 enterprise churn by 15%"
    assert out["status"] == "active"
    assert out["department_ids"] == [dept_a]
    assert out["agent_ids"] == [agent_1]
    assert user_id in out["member_user_ids"]
    db.commit.assert_awaited_once()

    with pytest.raises(CompanyError):
        await brain.create_mission(org_id, user_id, title="   ", db=db)


@pytest.mark.asyncio
async def test_closing_mission_auto_captures_learning():
    org_id = uuid.uuid4()
    user_id = uuid.uuid4()
    mission_id = uuid.uuid4()

    mission = CompanyMission(
        id=mission_id,
        organization_id=org_id,
        title="Free shipping promo experiment",
        brief="Test $0 shipping on orders > $50.",
        status="active",
        lead_user_id=user_id,
        decision_log=[{"text": "Activated $0 shipping promo", "by": str(user_id), "at": "2026-12-01T00:00:00Z"}],
    )

    added = []
    db = AsyncMock()
    db.add = MagicMock(side_effect=lambda obj: added.append(obj))
    res_mock = MagicMock()
    res_mock.scalar_one_or_none.return_value = mission
    db.execute = AsyncMock(return_value=res_mock)
    db.refresh = AsyncMock()

    out = await brain.update_mission(
        str(org_id),
        str(mission_id),
        str(user_id),
        status="achieved",
        outcome_summary="Conversion +14%, net margin +$8,400.",
        playbook_rule="Keep free shipping threshold at $50.",
        db=db,
    )

    assert out["status"] == "achieved"
    assert len(added) == 1
    learning = added[0]
    assert isinstance(learning, CompanyLearning)
    assert learning.verdict == "validated"
    assert learning.mission_id == mission_id
    assert "Keep free shipping" in (learning.playbook_rule or "")


@pytest.mark.asyncio
async def test_harvest_learnings_distills_measured_assignments():
    org_id = uuid.uuid4()
    user_id = uuid.uuid4()
    a_id = uuid.uuid4()

    assignment = CompanyAssignment(
        id=a_id,
        organization_id=org_id,
        title="Automated AR reminder cadence",
        brief="Send polite 7d/14d payment reminders.",
        done_when="Reduce overdue AR by 20%",
        accountable_user_id=user_id,
        expected={"metric": "overdue_ar_days", "target": 15, "baseline": 24},
        measured={"value": 12, "change": -12, "met": True, "at": "2026-12-10T00:00:00Z"},
    )

    res1 = MagicMock()
    res1.scalars.return_value.all.return_value = [assignment]
    res2 = MagicMock()
    res2.scalars.return_value.all.return_value = []

    added = []
    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[res1, res2])
    db.add = MagicMock(side_effect=lambda obj: added.append(obj))

    async def _refresh(obj):
        obj.id = uuid.uuid4()

    db.refresh = AsyncMock(side_effect=_refresh)

    out = await brain.harvest_learnings(str(org_id), str(user_id), db=db)
    assert out["harvested"] == 1
    assert out["learnings"][0]["verdict"] == "validated"
    assert out["learnings"][0]["assignment_id"] == str(a_id)
    assert "overdue_ar_days" in out["learnings"][0]["outcome_summary"]


@pytest.mark.asyncio
async def test_brain_context_lines_prioritizes_matching_rules_and_missions():
    org_id = uuid.uuid4()
    user_id = uuid.uuid4()

    l_churn = CompanyLearning(
        id=uuid.uuid4(),
        organization_id=org_id,
        title="Enterprise churn discount rule",
        outcome_summary="20% discount hurt margin",
        playbook_rule="Offer onboarding support instead of 20% churn discount.",
        verdict="invalidated",
        tags=["churn", "pricing"],
    )
    l_other = CompanyLearning(
        id=uuid.uuid4(),
        organization_id=org_id,
        title="Warehouse vacuum schedule",
        outcome_summary="Nightly vacuum reduced query latency.",
        playbook_rule="Keep nightly vacuum at 02:00 UTC.",
        verdict="validated",
        tags=["infra"],
    )
    mission = CompanyMission(
        id=uuid.uuid4(),
        organization_id=org_id,
        title="Q4 Enterprise Retention",
        status="active",
        lead_user_id=user_id,
        blockers=["Waiting on CSM outreach list"],
    )

    res1 = MagicMock()
    res1.scalars.return_value.all.return_value = [l_other, l_churn]
    res2 = MagicMock()
    res2.scalars.return_value.all.return_value = [mission]

    db = AsyncMock()
    db.execute = AsyncMock(side_effect=[res1, res2])

    lines = await brain.brain_context_lines(str(org_id), "Reduce enterprise churn this quarter", limit=1, db=db)
    assert len(lines) == 2
    assert "Enterprise churn discount rule" in lines[0]
    assert "Q4 Enterprise Retention (1 blockers)" in lines[1]

"""How often an alert checks: its own setting, the plan's minimum, and sensors."""
from datetime import datetime, timedelta, timezone

import pytest

from src.core import run_limits as L
from src.modules.alerts import alert_evaluator as ev


def _rule(minutes_ago=None, every=None, source="ds"):
    return {"id": "r", "org_id": "o", "data_source_id": source,
            "source": {"check_every_minutes": every} if every else None,
            "last_evaluated_at": datetime.now(timezone.utc) - timedelta(minutes=minutes_ago) if minutes_ago is not None else None}


def test_the_slower_of_the_rule_and_the_plan_wins():
    assert ev.check_every(_rule(), 15) == 15
    assert ev.check_every(_rule(every=60), 15) == 60
    assert ev.check_every(_rule(every=5), 15) == 15
    assert ev.check_due(_rule(), 1440) and ev.check_due(_rule(15), 15) and not ev.check_due(_rule(10), 15)


@pytest.mark.asyncio
async def test_a_cycle_holds_back_ordinary_alerts_but_not_sensors(monkeypatch):
    rules = [_rule(2, source="warehouse"), _rule(2, source="plant")]
    checked = []

    class Svc:
        def __init__(self, _db):
            pass

        async def list_active_rules(self):
            return rules

    async def floor(_org):
        return 15

    async def sensors(_db):
        return {"plant"}

    async def evaluate(_self, rule, _svc, _notifier):
        checked.append(rule["data_source_id"])

    monkeypatch.setattr("src.modules.alerts.alert_rules_service.AlertRulesService", Svc)
    monkeypatch.setattr(ev, "alert_floor", floor)
    monkeypatch.setattr(ev, "sensor_source_ids", sensors)
    monkeypatch.setattr(ev.AlertEvaluator, "_evaluate_rule", evaluate)
    await ev.AlertEvaluator().run_evaluation_cycle()
    assert checked == ["plant"]


@pytest.mark.asyncio
async def test_alerts_keep_running_when_the_plan_cannot_be_read(monkeypatch):
    monkeypatch.setattr(L, "_metered", lambda: True)

    async def broken(*_a):
        raise RuntimeError("no database")

    monkeypatch.setattr("src.modules.pricing.feature_gate.get_organization_plan", broken)
    assert await L.alert_floor("org") == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("billable,metered,used,refused", [
    (False, True, 60, True), (False, True, 59, False), (True, True, 5000, False), (False, False, 5000, False)])
async def test_only_free_plans_stop_a_persons_own_run(monkeypatch, billable, metered, used, refused):
    async def limits(*_a):
        return {"metered": metered, "billable": billable, "included_minutes": 60}

    async def minutes(*_a):
        return {"notebook": used}

    monkeypatch.setattr(L, "limits_for", limits)
    monkeypatch.setattr(L, "minutes_used", minutes)
    if refused:
        with pytest.raises(L.RunLimitError):
            await L.check_person_run(None, "org")
    else:
        await L.check_person_run(None, "org")

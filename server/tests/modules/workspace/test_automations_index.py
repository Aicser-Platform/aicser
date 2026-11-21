"""Automations: everything that runs on its own in one list, switched through each module's own route."""

import pytest

from src.core.tool_registry import ToolCaller, ToolError
from src.modules.workspace import automations as A

CALLER = ToolCaller(user_id="11111111-1111-1111-1111-111111111111", organization_id="o1", project_id="p1")


class _Entry:
    def __init__(self, route):
        self.route = route
        self.query_params = ("project_id",)
        self.path_params = ("schedule_id", "rule_id", "pipeline_id", "notebook_id", "workbook_id", "app_id")
        self.body_fields = ("enabled", "is_active", "frequency", "hour", "minute", "weekday", "timezone", "notify",
                            "timeout_s", "run_parameters")


LISTS = {
    "agent.list_schedules": {"schedules": [
        {"id": "s1", "name": "Morning check", "enabled": True, "frequency": "daily", "hour": 7, "minute": 0,
         "last_status": "completed", "last_run_at": "2026-11-20T00:00:00", "next_run_at": "2026-11-21T00:00:00"},
        {"id": "s2", "name": "Paused one", "enabled": False, "frequency": "weekly", "last_status": "failed"}]},
    "alerts.list_rules": {"rules": [
        {"id": "a1", "name": "Low stock", "is_active": True, "state": "firing", "source": {"check_every_minutes": 15},
         "last_evaluated_at": "2026-11-19T00:00:00"}]},
    "apps.list_apps": {"apps": [{"id": "app1", "name": "Helpdesk", "automations": [
        {"id": "x1", "name": "Notify owner", "enabled": True, "entity": "tickets", "on": ["create"]},
        {"id": "x2", "name": "Remind", "enabled": False, "entity": "tickets", "on": ["schedule"],
         "schedule": {"field": "due", "offset_days": -2}}]}]},
    "pipeline.list_pipelines": [
        {"id": "p1", "name": "Orders", "schedule_cron": "0 2 * * *", "enabled": True, "next_run_at": "2026-11-21T02:00:00"},
        {"id": "p2", "name": "Manual only", "schedule_cron": None, "enabled": False}],
    "notebook_runs.list_schedules": {"items": [
        {"id": "n1", "name": "Weekly report", "enabled": True, "frequency": "weekly", "weekday": 0, "hour": 9, "minute": 0,
         "last_status": "skipped: no data"}]},
    "drives.list_links": [{"id": "l1", "name": "Inbox", "schedule": "manual", "enabled": True}],
    "mlops.list_models": {"items": [{"id": "m1", "name": "Churn", "ops": {"score": {"schedule": "weekly"}, "retrain": {}}}]},
}


@pytest.fixture
def calls(monkeypatch):
    seen = []
    monkeypatch.setattr(A, "_entry", lambda app, route: _Entry(route))

    async def fake_invoke(caller, entry, args, app=None, timeout=None):
        seen.append((entry.route, dict(args)))
        if entry.route in LISTS:
            return {"status": 200, "data": LISTS[entry.route]}
        if entry.route == "notebook_runs.get_schedule":
            return {"status": 200, "data": {"schedule": {"enabled": True, "frequency": "weekly", "hour": 9, "minute": 0,
                                                         "weekday": 0, "timezone": "UTC", "notify": "failure",
                                                         "timeout_s": 600, "run_parameters": {}, "next_run_at": "x"}}}
        if entry.route == "apps.get_app":
            return {"status": 200, "data": {"id": "app1", "automations": LISTS["apps.list_apps"]["apps"][0]["automations"]}}
        if entry.route.endswith(("edit_schedule", "update_rule", "update_pipeline", "save_schedule", "set_automations")):
            return {"status": 200, "data": {}}
        raise ToolError("Not on this plan")

    monkeypatch.setattr(A, "invoke_route", fake_invoke)
    return seen


@pytest.mark.asyncio
async def test_one_list_attention_first_off_last(calls):
    out = await A.list_automations(None, CALLER)
    keys = [f"{r['kind']}:{r['id']}" for r in out["items"]]
    assert keys[0] == "alert:a1"  # firing: needs attention
    assert set(keys[-2:]) == {"task:s2", "app_automation:app1:x2"}  # what's off comes last
    assert "pipeline:p2" not in keys and "sync:l1" not in keys  # only started by hand: not listed
    assert "model:m1:score" in keys and "model:m1:retrain" not in keys
    assert out["attention"] == 1
    assert out["available"]["briefing"] is False  # not served here: listed as unavailable, nothing breaks
    by = {f"{r['kind']}:{r['id']}": r for r in out["items"]}
    assert by["task:s1"]["outcome"] == "ok" and by["task:s1"]["when"] == {"every": "daily", "hour": 7, "minute": 0}
    assert by["notebook:n1"]["outcome"] == "skipped" and by["notebook:n1"]["href"] == "/notebooks/n1"
    assert by["task:s2"]["next_at"] is None  # off: no next run
    assert by["app_automation:app1:x2"]["when"] == {"entity": "tickets", "date_field": "due", "offset_days": -2}
    # Project-scoped lists get the project; pipelines are organization-wide.
    assert ("agent.list_schedules", {"project_id": "p1"}) in calls
    assert ("pipeline.list_pipelines", {}) in calls


@pytest.mark.asyncio
async def test_switching_goes_through_each_modules_own_route(calls):
    await A.set_on(None, CALLER, "task", "s1", False)
    await A.set_on(None, CALLER, "alert", "a1", False)
    await A.set_on(None, CALLER, "notebook", "n1", False)
    await A.set_on(None, CALLER, "app_automation", "app1:x2", True)
    sent = {route: args for route, args in calls}
    assert sent["agent.edit_schedule"] == {"schedule_id": "s1", "enabled": False}
    assert sent["alerts.update_rule"] == {"rule_id": "a1", "is_active": False}
    nb = sent["notebook_runs.save_schedule"]
    assert nb["enabled"] is False and nb["frequency"] == "weekly" and "next_run_at" not in nb  # the rest kept as it was
    autos = sent["apps.set_automations"]["body"]
    assert [a["enabled"] for a in autos] == [True, True]


@pytest.mark.asyncio
async def test_kinds_switched_in_their_own_editor(calls):
    with pytest.raises(ValueError):
        await A.set_on(None, CALLER, "briefing", "b1", False)
    with pytest.raises(LookupError):
        await A.set_on(None, CALLER, "app_automation", "app1:missing", False)


def test_outcome_words():
    assert A.outcome("completed") == "ok"
    assert A.outcome("skipped: quiet hours") == "skipped"
    assert A.outcome("timeout") == "failed"
    assert A.outcome("pending") is None
    assert A.outcome(None) is None


def test_ai_usage_attaches_to_its_workflow():
    rows = [{"kind": "task", "id": "s1"}, {"kind": "app_automation", "id": "app1:x1"}, {"kind": "alert", "id": "a1"},
            {"kind": "decision", "id": "d1"}]
    A._attach_usage(rows, {"task": {"s1": {"runs": 3, "credits": 12.0, "tokens": 900}},
                           "app": {"app1": {"calls": 40, "tokens": 5000}}, "decision": {}})
    assert rows[0]["ai_30d"] == {"runs": 3, "credits": 12.0, "tokens": 900}
    assert rows[1]["ai_30d"] == {"calls": 40, "tokens": 5000, "scope": "app"}  # logged per app, said so
    assert "ai_30d" not in rows[2] and rows[3]["ai_30d"] is None  # nothing logged: no figure

"""App packages: a template's day-one extras (forms, approvals, reminders, document reading)."""

from types import SimpleNamespace

import pytest

from src.modules.apps import packages as P
from src.modules.apps.spec import TEMPLATES, parse


def test_every_package_names_a_template_and_reads_a_known_assistant():
    from src.modules.files.packages import PACKAGES

    for key, extra in P.EXTRAS.items():
        assert key in TEMPLATES
        if extra.get("reads"):
            assert extra["reads"] in PACKAGES


def test_gallery_says_what_comes_with_it():
    assert P.includes("hr") == ["form", "approvals", "calendar_invites"] and P.includes("inventory") == ["form"] and P.includes("helpdesk") == ["form", "reminders", "goals"]
    assert P.includes("accounts_payable") == ["approvals", "reminders", "reads_accounts_payable", "goals"]
    assert P.includes("invoicing") == ["reminders", "status_updates", "goals"]
    assert P.includes("crm") == ["form", "reminders", "status_updates", "goals", "views"]
    assert P.includes("nope") == []


def test_extras_pass_the_same_checks_as_a_persons_own():
    """Forms ask for every required field (or prefill it); automations validate against the template."""
    from src.modules.apps import automations, forms

    for key, extra in P.EXTRAS.items():
        spec = parse(dict(TEMPLATES[key]))
        for form in extra.get("forms") or []:
            forms.check_config(spec.entity(form["entity"]), dict(form["config"]))
        if extra.get("automations"):
            automations.normalize([dict(a) for a in extra["automations"]], spec, [], "u1")
        # Goals measure fields the template has (the same check a person's goal goes through).
        from src.modules.apps import goals

        app = SimpleNamespace(spec=TEMPLATES[key] | {}, name=key)
        for goal in extra.get("goals") or []:
            goals.check(app, goal["entity"], goal["measure"])


@pytest.mark.asyncio
async def test_set_up_reports_what_failed_and_keeps_going(monkeypatch):
    from src.modules.apps import service as S

    made = []

    async def save_view(app, user_id, body, view_id=None, actor=None):
        made.append(body["name"])
        return {"id": "v1"}

    async def set_automations(app, items, actor, user_id):
        raise ValueError("bad automation")

    monkeypatch.setattr(S, "save_view", save_view)
    monkeypatch.setattr(S, "set_automations", set_automations)
    async def no_goal(app, user_id, body):
        return {"name": body["name"]}

    from src.modules.apps import goals as G

    monkeypatch.setattr(G, "create", no_goal)
    out = await P.set_up(SimpleNamespace(id="a1", template="helpdesk"), "u1")
    assert made == ["Ask for help"] and out["forms"] == [{"id": "v1", "name": "Ask for help"}]
    assert out["goals"] == ["Days to solve", "Requests"]
    assert out["automations"] == [] and out["skipped"] == [{"what": "automations", "why": "bad automation"}]


def test_approval_can_go_to_whoever_set_it_up():
    from src.modules.apps import work

    e = parse(dict(TEMPLATES["hr"])).entity("leave_requests")
    act = {"type": "approve", "approvers": ["{owner}"], "mode": "any", "field": "status",
           "approved": "Approved", "rejected": "Rejected"}
    work.check_approve_action(act, e)  # no error: {owner} is the automation's owner, not a field


def test_making_a_field_required_never_fails_on_existing_records():
    """Required is enforced strictly when every record has a value, otherwise for new and edited records."""
    from src.modules.apps import ddl

    old = parse({"name": "T", "entities": [{"name": "items", "fields": [{"name": "name", "type": "text"},
                                                                         {"name": "d", "type": "text"}]}]})
    new = parse({"name": "T", "entities": [{"name": "items", "fields": [{"name": "name", "type": "text"},
                                                                         {"name": "d", "type": "text", "required": True},
                                                                         {"name": "e", "type": "date", "required": True}]}]})
    ops = ddl.plan(old, new, "app_x")
    sql = " ".join(s for op in ops for s in op["sql"])
    assert "NOT VALID" in sql and "not_null_violation" in sql
    assert 'ADD COLUMN "e" date NOT NULL' not in sql
    assert not any(op["destructive"] for op in ops)


def test_views_say_which_fields_to_index():
    from src.modules.apps import service as S

    cfg = {"sort": "due:desc", "group_by": "status", "conditions": [{"field": "amount", "op": "gt", "value": 1},
                                                                     {"field": "status", "op": "eq", "value": "Open"}]}
    assert S.view_fields(cfg) == ["due", "status", "amount"]


def test_calendar_invite_is_a_valid_event():
    from datetime import date, datetime, timezone

    from src.modules.apps import work

    ics = work.ics_event("u1@aicser", "Leave; Annual, 3 days", date(2026, 12, 1), date(2026, 12, 3),
                         organizer="boss@example.com", attendees=["a@example.com"], text="Line 1\nLine 2").decode()
    assert "METHOD:REQUEST" in ics and "DTSTART;VALUE=DATE:20261201" in ics and "DTEND;VALUE=DATE:20261204" in ics
    assert "SUMMARY:Leave\; Annual\\, 3 days" in ics and "DESCRIPTION:Line 1\\nLine 2" in ics
    assert "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:a@example.com" in ics and ics.endswith("\r\n")
    timed = work.ics_event("u2", "Call", datetime(2026, 12, 1, 9, 0, tzinfo=timezone.utc), None, organizer=None, attendees=[]).decode()
    assert "DTSTART:20261201T090000Z" in timed and "DTEND:20261201T100000Z" in timed and "METHOD:PUBLISH" in timed


def test_automation_conditions_compare_dates():
    from src.modules.apps import automations as A

    rec = {"due": "2026-12-10", "amount": 5}
    assert A._matches({"field": "due", "op": "gt", "value": "2026-12-01"}, rec)
    assert not A._matches({"field": "due", "op": "lt", "value": "2026-12-01"}, rec)
    assert A._matches({"field": "amount", "op": "gt", "value": "4"}, rec)


def test_app_limits_are_kept_and_checked():
    from src.modules.apps import policy

    a = policy.normalize({"limits": {"records_per_table": 1000, "ai_usd_per_month": 25}})
    assert a["limits"] == {"records_per_table": 1000, "ai_usd_per_month": 25.0}
    assert "limits" not in policy.normalize({})
    for bad in ({"records_per_table": 5}, {"ai_usd_per_month": 0.1}):
        with pytest.raises(ValueError):
            policy.normalize({"limits": bad})

"""KPI & Performance in the CRM: its tables and approval steps are valid, setting it up adds them once, the score is
weighted and rated by the tables themselves, and automatic KPIs read the person's own CRM records in the period."""

from datetime import datetime, timedelta, timezone

import pytest

from src.modules.apps import automations, kpi
from src.modules.apps.spec import TEMPLATES, parse
from tests.ee.modules.apps.test_platform import OTHER, _app, env  # noqa: F401 - the platform tests' database fixture

USER = "33333333-3333-3333-3333-333333333333"


@pytest.fixture(autouse=True)
def _no_background_dispatch(monkeypatch):
    """Saves start the automations (and live KPI figures) in the background; here the tests run them, in order."""
    monkeypatch.setattr(automations, "kick", lambda app_id: None)
ME = "sokha@example.com"


def test_the_kpi_tables_and_steps_are_valid_in_a_crm():
    spec = dict(TEMPLATES["crm"])
    spec = {**spec, "entities": [*spec["entities"], *kpi.ENTITIES]}
    s = parse(spec)
    assert {e.name for e in s.entities} >= set(kpi.TABLES)
    steps = automations.normalize([dict(a) for a in kpi.AUTOMATIONS], s, [], USER)
    assert [a["name"] for a in steps] == ["KPI: manager review", "KPI: HR approval", "KPI: returned", "KPI: submit reminder"]


async def test_setting_up_adds_the_tables_once_and_only_for_admins(env):
    from src.modules.apps import experience
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    # Before: only admins see Performance (to set it up), and it says it isn't ready.
    layout = experience.layout_for(app, None)
    assert layout["sections"][-1] == {"id": "people", "pages": [{"id": "performance", "icon": "target", "tool": "performance"}]}
    assert layout["kpi"]["ready"] is False
    await S.set_access(app, {"default_role": "editor"}, None)
    app = await S.load(str(app.id), org)
    rep = Actor(user_id=OTHER, email="rep@example.com")
    assert all(s["id"] != "people" for s in experience.layout_for(app, rep)["sections"])
    with pytest.raises(Exception):
        await kpi.setup(app, OTHER, rep)

    out = await kpi.setup(app, USER, None)
    assert out["added"] == kpi.TABLES and len(out["automations"]) == 4
    app = await S.load(str(app.id), org)
    assert (await kpi.setup(app, USER, None)) == {"added": [], "automations": [], "version": app.version, "widened": []}
    layout = experience.layout_for(app, rep)
    people = next(s for s in layout["sections"] if s["id"] == "people")
    assert [p["id"] for p in people["pages"]] == ["performance", "kpi_setup"]
    assert layout["kpi"]["ready"] and {"CRM: won sales", "CRM: calls made"} <= {s["label"] for s in layout["kpi"]["sources"]}
    assert layout["entities"]["kpi_library"]["columns"][0] == "name"


async def test_setting_up_again_adds_the_newer_sources_to_a_crm_set_up_earlier(env):
    import copy

    S, org, _ = env
    app = await _app(S, org, "crm")
    # Set up by an earlier version: the library and lines offered fewer sources.
    old = copy.deepcopy(kpi.ENTITIES)
    for e in old:
        for f in e["fields"]:
            if f["name"] == "source":
                f["choices"] = [kpi.MANUAL, "CRM: won sales", "CRM: leads won"]
    spec = copy.deepcopy(app.spec)
    spec["entities"].extend(old)
    await S.apply_change(str(app.id), spec, USER, allow_destructive=False, expected_version=app.version)
    app = await S.load(str(app.id), org)
    with pytest.raises(Exception):
        await S.write_record(app, kpi.LIBRARY, {"name": "Calls", "source": "CRM: calls made"}, USER)

    from src.modules.apps import experience

    assert experience.layout_for(app, None)["kpi"]["outdated"] is True
    out = await kpi.setup(app, USER, None)
    assert out["added"] == [] and out["widened"] == ["kpi_library.source", "kpi_lines.source"]
    app = await S.load(str(app.id), org)
    assert experience.layout_for(app, None)["kpi"]["outdated"] is False
    calls = await S.write_record(app, kpi.LIBRARY, {"name": "Calls", "source": "CRM: calls made"}, USER)
    assert calls["source"] == "CRM: calls made"
    # The old choice stays: records may use it.
    lib = next(e for e in app.spec["entities"] if e["name"] == kpi.LIBRARY)
    assert "CRM: leads won" in next(f for f in lib["fields"] if f["name"] == "source")["choices"]


async def test_a_scorecard_is_weighted_rated_and_reads_the_crm(env):
    S, org, _ = env
    app = await _app(S, org, "crm")
    await kpi.setup(app, USER, None)
    app = await S.load(str(app.id), org)
    today = datetime.now(timezone.utc).date()
    start, end = today.replace(day=1), today.replace(day=28)
    period = await S.write_record(app, kpi.PERIODS, {"name": "This month", "kind": "Monthly", "start_on": start.isoformat(),
                                                     "end_on": end.isoformat()}, USER)
    card = await S.write_record(app, kpi.SCORECARDS, {"title": "Sokha", "employee_email": ME, "period": period["id"],
                                                      "manager_email": "mgr@example.com"}, USER)

    def line(name, weight, target, **more):
        return S.write_record(app, kpi.LINES, {"name": name, "scorecard": card["id"], "weight": weight, "target": target,
                                               **more}, USER)

    sales = await line("Revenue", 40, 20000, source="CRM: won sales", unit="Money")
    calls = await line("Calls made", 30, 10, source="CRM: calls made")
    await line("Late count", 30, 2, direction=kpi.LOWER, actual=1)

    # Sokha's won deals in the period (and ones that don't count: someone else's, last year's, still open).
    first = start.isoformat()
    for title, amount, stage, owner, closed in [("ABA", 10000, "Closed Won", ME, first), ("Wing", 5000, "Closed Won", ME, first),
                                                ("Other rep", 9000, "Closed Won", "dara@example.com", first),
                                                ("Last year", 7000, "Closed Won", ME, (start - timedelta(days=400)).isoformat()),
                                                ("Open", 3000, "Negotiation", ME, None)]:
        await S.write_record(app, "deals", {"title": title, "amount": amount, "stage": stage, "owner_email": owner,
                                            "closed_on": closed}, USER)
    now = datetime.combine(start, datetime.min.time(), timezone.utc) + timedelta(hours=10)
    for i in range(8):
        await S.write_record(app, "activities", {"subject": f"Call {i}", "kind": "Call", "owner_email": ME, "done": True,
                                                 "done_at": now.isoformat()}, USER)
    await S.write_record(app, "activities", {"subject": "Not done", "kind": "Call", "owner_email": ME, "due": now.isoformat()}, USER)

    out = await kpi.refresh_actuals(app, card["id"], USER, None)
    assert out["updated"] == 2
    got = {r["id"]: r["actual"] for r in out["lines"]}
    assert float(got[sales["id"]]) == 15000 and float(got[calls["id"]]) == 8
    # Unchanged figures aren't written again.
    assert (await kpi.refresh_actuals(app, card["id"], USER, None))["updated"] == 0

    # 75% × 40 + 80% × 30 + 120% (capped; 1 late against 2) × 30 = 90% → Excellent.
    scored = await S.get_record(app, kpi.SCORECARDS, card["id"])
    assert float(scored["score"]) == 90.0 and scored["rating"] == "Excellent"


async def test_only_the_people_on_a_scorecard_refresh_it_and_never_once_approved(env):
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    await kpi.setup(app, USER, None)
    await S.set_access(app, {"default_role": "editor"}, None)
    app = await S.load(str(app.id), org)
    period = await S.write_record(app, kpi.PERIODS, {"name": "Q", "kind": "Quarterly", "start_on": "2027-01-01",
                                                     "end_on": "2027-03-31"}, USER)
    card = await S.write_record(app, kpi.SCORECARDS, {"title": "Sokha", "employee_email": ME, "period": period["id"]}, USER)
    with pytest.raises(Exception):
        await kpi.refresh_actuals(app, card["id"], OTHER, Actor(user_id=OTHER, email="nosy@example.com"))
    assert (await kpi.refresh_actuals(app, card["id"], OTHER, Actor(user_id=OTHER, email=ME)))["updated"] == 0
    await S.write_record(app, kpi.SCORECARDS, {"status": kpi.APPROVED}, USER, record_id=card["id"])
    with pytest.raises(Exception):
        await kpi.refresh_actuals(app, card["id"], USER, None)


async def _card(S, app, start, end, status=None, email=ME):
    period = await S.write_record(app, kpi.PERIODS, {"name": f"{start}", "kind": "Monthly", "start_on": start.isoformat(),
                                                     "end_on": end.isoformat()}, USER)
    card = await S.write_record(app, kpi.SCORECARDS, {"title": f"{email} {start}", "employee_email": email,
                                                      "period": period["id"], "manager_email": "mgr@example.com"}, USER)
    line = await S.write_record(app, kpi.LINES, {"name": "Calls", "scorecard": card["id"], "weight": 100, "target": 10,
                                                 "source": "CRM: calls made"}, USER)
    if status:
        await S.write_record(app, kpi.SCORECARDS, {"status": status}, USER, record_id=card["id"])
    return card, line


async def test_open_scorecards_follow_the_crm_as_it_changes(env):
    from src.modules.apps import automations


    S, org, _ = env
    app = await _app(S, org, "crm")
    await kpi.setup(app, USER, None)
    app = await S.load(str(app.id), org)
    today = datetime.now(timezone.utc).date()
    start, end = today.replace(day=1), today.replace(day=28)
    # Two calls done before the scorecard existed: a new scorecard reads them by itself.
    for i in range(2):
        await S.write_record(app, "activities", {"subject": f"Call {i}", "kind": "Call", "owner_email": ME, "done": True,
                                                 "done_at": f"{start.isoformat()}T09:00:00+00:00"}, USER)
    card, line = await _card(S, app, start, end)
    old, old_line = await _card(S, app, start, end, status=kpi.APPROVED)
    await S.write_record(app, kpi.LINES, {"actual": 1}, USER, record_id=old_line["id"])
    await automations.dispatch(str(app.id))
    assert (await S.get_record(app, kpi.LINES, line["id"]))["actual"] == 2

    # A third call: the figure follows. Someone else's call doesn't count; the approved scorecard stays as it was.
    await S.write_record(app, "activities", {"subject": "Call 3", "kind": "Call", "owner_email": ME, "done": True,
                                             "done_at": f"{start.isoformat()}T10:00:00+00:00"}, USER)
    await S.write_record(app, "activities", {"subject": "Theirs", "kind": "Call", "owner_email": "other@example.com",
                                             "done": True, "done_at": f"{start.isoformat()}T10:00:00+00:00"}, USER)
    await automations.dispatch(str(app.id))
    assert (await S.get_record(app, kpi.LINES, line["id"]))["actual"] == 3
    assert (await S.get_record(app, kpi.LINES, old_line["id"]))["actual"] == 1
    # The refresh's own writes don't start another round.
    assert await automations.dispatch(str(app.id)) >= 0
    assert (await S.get_record(app, kpi.LINES, line["id"]))["actual"] == 3


async def test_a_reminder_to_submit_three_days_before_the_period_ends(env, monkeypatch):
    import sqlalchemy as sa

    from src.db.session import async_session
    from src.modules.apps import automations, work
    from src.modules.apps.models import AppWorkItem

    sent: list = []

    async def email(to, title, text, link):
        sent.append((tuple(to), title))

    async def push(*_a, **_k):
        return None

    monkeypatch.setattr(work, "_email", email)  # outbound email and pushes aren't part of this test
    monkeypatch.setattr(work, "_push", push)

    S, org, _ = env
    app = await _app(S, org, "crm")
    await kpi.setup(app, USER, None)
    app = await S.load(str(app.id), org)
    today = datetime.now(timezone.utc).date()
    soon = today + timedelta(days=2)
    draft, _ = await _card(S, app, soon - timedelta(days=27), soon)
    await _card(S, app, soon - timedelta(days=27), soon, status=kpi.SUBMITTED, email="done@example.com")
    await _card(S, app, today + timedelta(days=1), today + timedelta(days=30), email="later@example.com")

    await automations.run_timers(str(app.id))
    await automations.run_timers(str(app.id))  # once only
    async with async_session() as db:
        items = (await db.execute(sa.select(AppWorkItem).where(AppWorkItem.app_id == app.id,
                                                               AppWorkItem.kind == "reminder"))).scalars().all()
    assert [(i.assignee_email, str(i.record_id)) for i in items] == [(ME, str(draft["id"]))]
    assert items[0].title.startswith("Please submit your scorecard")
    assert [to for to, _ in sent] == [(ME,)]

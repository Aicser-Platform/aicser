"""Business exceptions become incidents in My work (src/core/ops_signals.py → catalog/ops_incidents.py): money that
needs a person, an automation that failed (closed by its next clean run), messages an account can't deliver."""

from decimal import Decimal
from types import SimpleNamespace

import pytest

from src.core import ops_signals


def test_business_causes_are_incident_causes():
    for cause in ("payment_stuck", "payment_unknown", "automation_run", "message_send"):
        c = ops_signals.CAUSES[cause]
        assert c["serious"] and ops_signals.cause_of(c["event"]) == cause


@pytest.fixture
def heard(monkeypatch):
    calls = []

    async def failure(org, cause, subject, **kw):
        calls.append(("failed", org, cause, str(subject), kw))

    async def recovered(org, cause, subject, **kw):
        calls.append(("recovered", org, cause, str(subject), kw))

    monkeypatch.setattr(ops_signals, "report_failure", failure)
    monkeypatch.setattr(ops_signals, "report_recovered", recovered)
    return calls


@pytest.mark.asyncio
async def test_a_failing_automation_is_one_incident_and_its_next_clean_run_closes_it(heard):
    from src.modules.apps import automations

    app = SimpleNamespace(id="app-1", organization_id="org-1", name="Bookings", created_by="u-1", project_id=None)
    rule = {"id": "a-1", "name": "Confirm new bookings"}
    await automations._signal(app, rule, RuntimeError("No email to send to"))
    await automations._signal(app, rule, None)
    (kind, org, cause, subject, kw), (kind2, *_rest) = heard
    assert (kind, org, cause, subject) == ("failed", "org-1", "automation_run", "app-1:a-1")
    long = ops_signals.subject_key("6f1c0e2a-0000-4000-8000-000000000001", "6f1c0e2a-0000-4000-8000-000000000002")
    assert len(long) <= 64 and long == ops_signals.subject_key("6f1c0e2a-0000-4000-8000-000000000001",
                                                               "6f1c0e2a-0000-4000-8000-000000000002")
    assert kw["owner_user_id"] == "u-1" and "Confirm new bookings" in kw["name"] and "tab=automations" in kw["href"]
    assert kind2 == "recovered"


@pytest.mark.asyncio
async def test_messages_an_account_cannot_deliver_are_one_incident_per_account(heard):
    from src.modules.messaging import send

    account = {"id": "acc-1", "organization_id": "org-1", "name": "Shop line", "provider": "whatsapp", "created_by": "u-2"}
    await send._signal(account, RuntimeError("Token expired"))
    await send._signal(account, None)
    assert [(c[0], c[2], c[3]) for c in heard] == [("failed", "message_send", "acc-1"), ("recovered", "message_send", "acc-1")]
    assert heard[0][4]["owner_user_id"] == "u-2"


# ── With a database ──────────────────────────────────────────────────────────────────────────

from tests.ee.modules.apps.test_payments import pay  # noqa: E402,F401
from tests.ee.modules.apps.test_platform import USER, env  # noqa: E402,F401


@pytest.mark.asyncio
async def test_a_payment_no_link_asked_for_is_money_a_person_must_place(pay, heard):
    from src.modules.apps import pay_providers as PP

    S, org, P = pay
    acct = await P.save_account(org, USER, "qr", "Bank QR", {"scheme": "KHQR", "qr_payload": "00020101021229370016"}, {})
    assert await P.apply_event(acct["id"], PP.Event(status="paid", provider_ref="pi_unknown", amount=Decimal("42"))) is None
    [(kind, got_org, cause, subject, kw)] = heard
    assert (kind, got_org, cause) == ("failed", org, "payment_unknown")
    assert subject == ops_signals.subject_key(acct["id"], "pi_unknown") and len(subject) <= 64 and "42" in kw["name"]


@pytest.mark.asyncio
async def test_the_incident_counts_repeats_closes_on_recovery_and_a_persons_fix_becomes_a_test_case(env, monkeypatch):
    import sqlalchemy as sa

    from src.modules.agent import learning
    from src.modules.catalog import ops_incidents as O

    S, org, engine = env

    async def no_notice(_row):
        return None

    monkeypatch.setattr(O, "announce", no_notice)
    payload = {"subject_id": "app-x:a-1", "name": "Confirm new bookings in Bookings", "error": "No email to send to",
               "owner_user_id": USER}
    first = await O.failed(org, "automation_run", payload)
    assert await O.failed(org, "automation_run", payload) == first  # a repeat counts up, no second incident
    async with engine.connect() as c:
        row = (await c.execute(sa.text("SELECT status, occurrences, assignee_user_id::text FROM catalog_incidents "
                                       "WHERE id = CAST(:i AS uuid)"), {"i": first})).one()
    assert (row[0], row[1], row[2]) == ("open", 2, USER)
    assert await O.recovered(org, "automation_run", "app-x:a-1") == 1

    stuck = await O.failed(org, "payment_stuck", {"subject_id": "req-1", "name": "100 USD for INV-7", "error": "locked"})
    from src.db.session import async_session
    from src.modules.catalog.models import QualityIncident

    async with async_session() as db:
        inc = await db.get(QualityIncident, __import__("uuid").UUID(stuck))
        inc.status, inc.resolution, inc.lesson = "resolved", "The invoice was locked; unlocked it and added the payment.", \
            "Check the record's lock first."
        inc.resolved_by = __import__("uuid").UUID(USER)
        await db.commit()
        await db.refresh(inc)
    assert await learning.from_incident(inc)
    assert await learning.from_incident(inc)  # closing it again updates the same case
    cases = [c for c in await learning.list_cases(org) if c["why"] == "incident"]
    assert len(cases) == 1 and "unlocked it" in cases[0]["expected"] and "Investigate this incident" in cases[0]["goal"]
    async with engine.begin() as c:
        await c.execute(sa.text("DELETE FROM agent_eval_cases WHERE organization_id = CAST(:o AS uuid)"), {"o": org})
        await c.execute(sa.text("DELETE FROM catalog_incidents WHERE organization_id = CAST(:o AS uuid)"), {"o": org})

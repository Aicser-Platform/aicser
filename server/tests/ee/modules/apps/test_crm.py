"""The CRM app: its schema as a sales team works (sources, B2B stages, calls and meetings with a time, quotes and
invoices with VAT and KHQR, tickets, targets), and the package that comes with it."""

from types import SimpleNamespace

import pytest

from src.modules.apps import automations, ddl, goals, packages, service, suites
from src.modules.apps.spec import TEMPLATES, parse

USER = "33333333-3333-3333-3333-333333333333"


def _crm():
    return parse(dict(TEMPLATES["crm"]))


def test_the_crm_has_what_the_sales_team_works_with():
    s = _crm()
    assert [e.name for e in s.entities] == ["leads", "accounts", "contacts", "deals", "activities", "quotes", "quote_lines",
                                            "invoices", "invoice_lines", "tickets", "sales_targets"]
    f = {e.name: {x.name: x for x in e.fields} for e in s.entities}
    assert f["deals"]["stage"].choices == suites.CRM_STAGES
    assert {"Facebook Ads", "Telegram", "Website"} <= set(f["leads"]["source"].choices)
    assert f["activities"]["due"].type == "datetime"  # "Today, 10:30 AM"
    assert f["invoices"]["khqr_link"].type == "url" and f["invoices"]["vat_rate"].default == 10
    assert s.entity("accounts").label == "Companies"
    # A deal can start from a lead before its company is known.
    assert not f["deals"]["account"].required


def test_the_crm_package_is_valid():
    s = _crm()
    extra = packages.EXTRAS["crm"]
    assert automations.normalize([dict(a) for a in extra["automations"]], s, [], USER)
    app = SimpleNamespace(spec=s.model_dump(), access={})
    for v in extra["views"]:
        service._check_view(app, v["entity"], v["kind"], dict(v["config"]))
    for g in extra["goals"]:
        goals.check(app, g["entity"], g["measure"])
    for form in extra["forms"]:
        service._check_view(app, form["entity"], "form", dict(form["config"]))
    assert ddl.plan(None, s, "app_test")
    # Nothing still says the old stage names.
    text = str(extra)
    assert "'Won'" not in text and "'Lost'" not in text


@pytest.mark.parametrize("formula_field", [("quotes", "total"), ("invoices", "total"), ("invoices", "balance"),
                                           ("quote_lines", "amount"), ("deals", "weighted_amount")])
def test_money_is_calculated(formula_field):
    entity, name = formula_field
    f = next(x for x in _crm().entity(entity).fields if x.name == name)
    assert f.type == "formula" and f.result == "money"


# ── With a database ──────────────────────────────────────────────────────────────────────────

from datetime import datetime, timedelta, timezone  # noqa: E402

from tests.ee.modules.apps.test_platform import OTHER, _app, env  # noqa: E402,F401 - the platform tests' database fixture

ME = "sokha@example.com"


async def _deal(S, app, title, amount, stage, owner=ME, **more):
    return await S.write_record(app, "deals", {"title": title, "amount": amount, "stage": stage, "owner_email": owner, **more}, USER)


async def test_the_home_page_reads_the_pipeline_and_today(env):
    from src.modules.apps import experience
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    today = datetime.now(timezone.utc).date()
    await _deal(S, app, "ABA Bank POS", 12000, "Negotiation")
    await _deal(S, app, "Hotel booking", 3000, "Discovery", owner="dara@example.com")
    await _deal(S, app, "Old KHR deal", 9_000_000, "Discovery", currency="KHR")
    await _deal(S, app, "Won one", 5000, "Closed Won", closed_on=today.isoformat())
    await _deal(S, app, "Lost one", 800, "Closed Lost", closed_on=today.isoformat())
    for source in ("Facebook Ads", "Facebook Ads", "Telegram"):
        await S.write_record(app, "leads", {"name": f"Lead {source}", "source": source}, USER)
    now = datetime.now(timezone.utc)
    await S.write_record(app, "activities", {"subject": "Call ABA", "kind": "Call", "due": (now + timedelta(minutes=5)).isoformat(),
                                             "owner_email": ME}, USER)
    await S.write_record(app, "activities", {"subject": "Send deck", "due": (now - timedelta(days=2)).isoformat(),
                                             "owner_email": ME}, USER)
    await S.write_record(app, "activities", {"subject": "Someone else's", "due": now.isoformat(), "owner_email": "dara@example.com"}, USER)
    await S.write_record(app, "sales_targets", {"owner_email": ME, "month": today.replace(day=1).isoformat(), "amount": 10000}, USER)

    me = Actor(user_id=USER, email=ME, org_admin=True)
    home = await experience.crm_home(app, me, tz="UTC")
    p = home["pipeline"]
    assert home["currency"] == "USD" and home["other_currencies"] == ["KHR"]
    assert p["open_amount"] == 15000 and p["open_deals"] == 2  # the KHR deal is counted apart, not added
    stages = {s["stage"]: s for s in p["stages"]}
    assert stages["Negotiation"]["amount"] == 12000 and stages["Closed Won"]["amount"] == 5000
    assert "Closed Lost" not in stages
    assert home["closed_won"]["amount"] == 5000 and home["closed_won"]["win_rate"] == 50.0
    assert home["leads_today"]["count"] == 3 and home["leads_today"]["by_source"][0] == {"source": "Facebook Ads", "count": 2}
    tasks = home["my_tasks"]
    assert tasks["today"] == 1 and tasks["overdue"] == 1 and tasks["calls_meetings"] == 1
    assert [t["subject"] for t in tasks["items"]] == ["Send deck", "Call ABA"] and tasks["items"][0]["overdue"]
    reps = {r["email"]: r for r in home["sales_per_rep"]["reps"]}
    assert reps[ME]["closed_won"] == 5000 and reps[ME]["target"] == 10000 and home["sales_per_rep"]["quota"] == 50.0
    assert home["next_action"] is None  # everything was touched just now

    # A week on, the biggest of my quiet open deals is the next thing to do.
    later = await experience.crm_home(app, me, tz="UTC", now=now + timedelta(days=7))
    assert later["next_action"]["title"] == "ABA Bank POS" and later["next_action"]["quiet_days"] >= 5


async def test_the_home_page_keeps_to_the_persons_rules(env):
    from src.modules.apps import experience
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    await _deal(S, app, "Mine", 1000, "Discovery", owner="rep@example.com")
    await _deal(S, app, "Not mine", 9000, "Discovery")
    await S.set_access(app, {"default_role": "viewer", "rules": {"deals": {"read": "own", "owner_field": "owner_email"}}}, None)
    app = await S.load(str(app.id), org)
    rep = Actor(user_id=OTHER, email="rep@example.com")
    home = await experience.crm_home(app, rep, tz="UTC")
    assert home["pipeline"]["open_amount"] == 1000
    # Amounts hidden from them: no money on the page at all.
    await S.set_access(app, {"default_role": "viewer", "hidden_fields": {"deals": ["amount"]}}, None)
    app = await S.load(str(app.id), org)
    home = await experience.crm_home(app, rep, tz="UTC")
    assert "pipeline" not in home and home["next_action"] is None and home["sales_per_rep"] is None
    layout = experience.layout_for(app, rep)
    assert layout["quick_add"] == []  # viewers add nothing
    assert all(p.get("aicser") != "{app_id}" for s in layout["sections"] for p in s["pages"])


# The CRM as it was first made (before the stages, tickets and invoices).
OLD_CRM = {"name": "CRM", "entities": [
    {"name": "leads", "title_field": "name", "fields": [
        {"name": "name", "required": True}, {"name": "email", "type": "email"}, {"name": "company"},
        {"name": "source", "type": "choice", "choices": ["Website", "Referral", "Ads", "Other"], "default": "Website"},
        {"name": "status", "type": "choice", "choices": ["New", "Contacted", "Qualified", "Won", "Lost"], "default": "New", "required": True},
        {"name": "owner_email", "type": "email"}]},
    {"name": "accounts", "title_field": "name", "fields": [{"name": "name", "required": True, "unique": True}, {"name": "industry"}]},
    {"name": "contacts", "title_field": "full_name", "fields": [
        {"name": "full_name", "required": True}, {"name": "account", "type": "relation", "relation": "accounts", "on_delete": "set_null"}]},
    {"name": "deals", "title_field": "title", "fields": [
        {"name": "title", "required": True}, {"name": "account", "type": "relation", "relation": "accounts", "required": True},
        {"name": "amount", "type": "money", "min": 0},
        {"name": "stage", "type": "choice", "choices": ["Discovery", "Proposal", "Negotiation", "Won", "Lost"], "default": "Discovery",
         "required": True},
        {"name": "owner_email", "type": "email"}, {"name": "closed_on", "type": "date"}]},
    {"name": "activities", "title_field": "subject", "fields": [
        {"name": "subject", "required": True}, {"name": "kind", "type": "choice", "choices": ["Call", "Email", "Meeting", "Task"]},
        {"name": "due", "type": "date"}, {"name": "done", "type": "boolean", "default": False},
        {"name": "deal", "type": "relation", "relation": "deals", "on_delete": "cascade"}]},
]}


async def test_an_earlier_crm_is_upgraded_without_losing_anything(env):
    import sqlalchemy as sa

    from src.modules.apps import experience, upgrade

    S, org, engine = env
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=OLD_CRM)
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE app_definitions SET template = 'crm' WHERE id = :i"), {"i": made["id"]})
    app = await S.load(made["id"], org)
    acc = await S.write_record(app, "accounts", {"name": "ABA"}, USER)
    old_lead = await S.write_record(app, "leads", {"name": "Rep", "company": "aba"}, USER)
    won = await S.write_record(app, "deals", {"title": "POS", "account": acc["id"], "amount": 500, "stage": "Won"}, USER)
    prop = await S.write_record(app, "deals", {"title": "Loans", "account": acc["id"], "amount": 900, "stage": "Proposal"}, USER)
    act = await S.write_record(app, "activities", {"subject": "Call", "due": "2026-11-30"}, USER)
    await S.set_automations(app, [{"name": "Won", "entity": "deals", "on": ["update"], "changed": ["stage"],
                                   "when": [{"field": "stage", "op": "eq", "value": "Won"}],
                                   "actions": [{"type": "remind", "people": ["{owner}"], "title": "Won {title}"}]}], None, USER)
    app = await S.load(made["id"], org)
    assert upgrade.available(app) and "tickets" in experience.missing(app)

    plan = await upgrade.plan(app)
    assert {(r["from"], r["to"], r["records"]) for r in plan["renames"]} == {("Won", "Closed Won", 1), ("Proposal", "Proposal Sent", 1)}
    assert plan["widened"] == ["activities.due"]

    out = await upgrade.apply(made["id"], org, USER, app.version)
    app = await S.load(made["id"], org)
    assert (await S.get_record(app, "leads", old_lead["id"]))["account"] == acc["id"]
    assert not experience.missing(app) and not upgrade.available(app)
    assert (await S.get_record(app, "deals", won["id"]))["stage"] == "Closed Won"
    assert (await S.get_record(app, "deals", prop["id"]))["stage"] == "Proposal Sent"
    assert str((await S.get_record(app, "activities", act["id"]))["due"]).startswith("2026-11-30")
    stage = next(f for e in app.spec["entities"] if e["name"] == "deals" for f in e["fields"] if f["name"] == "stage")
    assert stage["choices"] == suites.CRM_STAGES  # the old names left the list
    deals = next(e for e in app.spec["entities"] if e["name"] == "deals")
    assert {f["name"] for f in deals["fields"]} >= {"title", "closed_on", "currency", "next_step"}
    assert next(a for a in app.automations if a["name"] == "Won")["when"][0]["value"] == "Closed Won"
    assert "Urgent ticket" in out["upgrade"]["automations"] and "Tickets by status" in out["upgrade"]["views"]
    await S.write_record(app, "tickets", {"subject": "Printer down", "priority": "Urgent"}, USER)


async def test_a_lead_and_a_task_keep_files_and_an_older_crm_turns_that_on(env):
    import copy

    import sqlalchemy as sa

    from src.modules.apps import crm
    from src.modules.apps.policy import Actor

    S, org, engine = env
    # A CRM made before leads and tasks had attachments.
    old = copy.deepcopy(suites.CRM_SALES)
    for e in old["entities"]:
        e["fields"] = [f for f in e["fields"] if f["name"] != "attachments"]
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=old)
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE app_definitions SET template = 'crm' WHERE id = :i"), {"i": made["id"]})
    app = await S.load(made["id"], org)
    lead = await S.write_record(app, "leads", {"name": "Dara"}, USER)
    await S.set_access(app, {"default_role": "editor"}, None)
    app = await S.load(made["id"], org)
    with pytest.raises(Exception):  # only the app's admins change its tables
        await crm.turn_on_attachments(app, "leads", OTHER, Actor(user_id=OTHER, email="rep@example.com"))
    with pytest.raises(Exception):
        await crm.turn_on_attachments(app, "accounts", USER, None)
    from src.modules.apps import experience

    assert set(experience.layout_for(app, None)["attachments_off"]) == set(crm.ATTACHABLE)
    assert (await crm.turn_on_attachments(app, "leads", USER, None))["added"] == ["leads"]
    app = await S.load(made["id"], org)
    # One click turns it on for the rest (deals, tasks, tickets), in one change.
    assert set((await crm.turn_on_attachments(app, "all", USER, None))["added"]) == {"deals", "activities", "tickets"}
    app = await S.load(made["id"], org)
    assert (await crm.turn_on_attachments(app, "all", USER, None))["added"] == []  # already there: nothing changes
    assert experience.layout_for(app, None)["attachments_off"] == []

    proposal = await S.save_file(app, "Proposal.pdf", "application/pdf", b"%PDF-1.4 proposal", USER)
    photo = await S.save_file(app, "site.jpg", "image/jpeg", b"\xff\xd8\xff photo", USER)
    rows = await S.write_record(app, "leads", {"name": "Sophea", "attachments": [proposal, photo]}, USER)
    assert [f["name"] for f in rows["attachments"]] == ["Proposal.pdf", "site.jpg"]
    assert rows["attachments"][0]["size"] == len(b"%PDF-1.4 proposal")
    task = await S.write_record(app, "activities", {"subject": "Site visit", "attachments": [photo]}, USER)
    assert task["attachments"][0]["id"] == photo["id"]
    assert (await S.get_record(app, "leads", lead["id"]))["name"] == "Dara"  # records made before stay


def test_a_new_crm_has_attachments_on_leads_deals_tasks_and_tickets():
    s = _crm()
    for entity in ("leads", "deals", "activities", "tickets"):
        assert next(f for f in next(e for e in s.entities if e.name == entity).fields if f.name == "attachments").type == "file"


async def test_a_lead_becomes_a_company_contact_and_deal(env):
    from src.modules.apps import crm
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    me = Actor(user_id=USER, email=ME, org_admin=True)
    lead = await S.write_record(app, "leads", {"name": "Sokha Chan", "company": "ABA Bank", "phone": "+855 12 345 678",
                                               "source": "Telegram", "need": "50 POS terminals"}, USER)
    out = await crm.convert_lead(app, lead["id"], USER, me, amount=12000)
    assert out["account"]["name"] == "ABA Bank" and out["contact"]["account"] == out["account"]["id"]
    deal = out["deal"]
    assert (deal["title"], deal["stage"], float(deal["amount"]), deal["source"]) == ("ABA Bank", "Qualification", 12000, "Telegram")
    assert deal["contact"] == out["contact"]["id"] and deal["owner_email"] == ME
    assert out["lead"]["status"] == "Converted" and out["lead"]["deal"] == deal["id"]
    with pytest.raises(S.AppError, match="already converted"):
        await crm.convert_lead(app, lead["id"], USER, me)
    # A second lead from the same company joins it rather than making another.
    other = await S.write_record(app, "leads", {"name": "Dara", "company": "ABA Bank"}, USER)
    again = await crm.convert_lead(app, other["id"], USER, me)
    assert again["account"]["id"] == out["account"]["id"]
    assert (await S.list_records(app, "accounts"))["total"] == 1


async def test_a_failed_conversion_leaves_nothing_behind(env, monkeypatch):
    from src.modules.apps import crm
    from src.modules.apps import records as R

    S, org, _ = env
    app = await _app(S, org, "crm")
    lead = await S.write_record(app, "leads", {"name": "Vanna", "company": "Smart Axiata"}, USER)
    real = R.write_record

    async def failing(app_, entity, values, *a, **kw):
        if entity == "deals":
            raise S.AppError("deal refused")
        return await real(app_, entity, values, *a, **kw)

    monkeypatch.setattr(R, "write_record", failing)
    with pytest.raises(S.AppError, match="deal refused"):
        await crm.convert_lead(app, lead["id"], USER, None)
    monkeypatch.setattr(R, "write_record", real)
    assert (await S.list_records(app, "accounts"))["total"] == 0 and (await S.list_records(app, "contacts"))["total"] == 0
    assert (await S.get_record(app, "leads", lead["id"]))["status"] == "New"


async def test_a_quote_becomes_an_invoice_with_its_lines(env):
    from datetime import date

    from src.modules.apps import crm

    S, org, _ = env
    app = await _app(S, org, "crm")
    acc = await S.write_record(app, "accounts", {"name": "Lucky Supermarket"}, USER)
    assert await crm.next_number(app, "quotes") == "QT-1001"
    q = await S.write_record(app, "quotes", {"number": "QT-2041", "account": acc["id"], "issued_on": "2026-12-01",
                                             "status": "Sent", "khqr_link": "https://pay.example.com/qt2041"}, USER)
    assert await crm.next_number(app, "quotes") == "QT-2042"
    await S.write_record(app, "quote_lines", {"quote": q["id"], "description": "POS terminal", "quantity": 2, "unit_price": 500,
                                              "discount": 10}, USER)
    await S.write_record(app, "quote_lines", {"quote": q["id"], "description": "Setup", "quantity": 1, "unit_price": 100}, USER)
    assert float((await S.get_record(app, "quotes", q["id"]))["total"]) == 1100.0  # (900 + 100) + 10% VAT

    out = await crm.quote_to_invoice(app, q["id"], USER, None, today=date(2026, 12, 4))
    inv = out["invoice"]
    assert out["lines"] == 2 and inv["number"] == "INV-1001" and inv["account"] == acc["id"] and inv["quote"] == q["id"]
    assert str(inv["due_on"]) == "2026-12-18" and inv["khqr_link"] == "https://pay.example.com/qt2041"
    assert float(inv["total"]) == 1100.0 and float(inv["balance"]) == 1100.0
    assert (await S.get_record(app, "quotes", q["id"]))["status"] == "Accepted"
    with pytest.raises(S.AppError, match="already made"):
        await crm.quote_to_invoice(app, q["id"], USER, None)


async def test_the_layout_says_how_each_table_shows(env):
    from src.modules.apps import experience
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    await S.set_access(app, {"default_role": "viewer", "hidden_fields": {"deals": ["amount"]}}, None)
    app = await S.load(str(app.id), org)
    viewer = experience.layout_for(app, Actor(user_id=OTHER, email="rep@example.com"))
    deals = viewer["entities"]["deals"]
    assert "amount" not in deals["columns"] and "amount" not in deals["facts"] and "sum" not in deals["board"]
    assert viewer["entities"]["leads"]["actions"] == []  # viewers convert nothing
    admin = experience.layout_for(app, None)
    assert admin["entities"]["leads"]["actions"] == ["convert_lead"]
    assert admin["entities"]["quotes"]["document"] == {"lines": "quote_lines", "via": "quote"}
    # Inbox, reports and automations open inside the mini app (never sent back to Aicser); automations for admins.
    pages = lambda lay: {p["id"]: p for sec in lay["sections"] for p in sec["pages"]}  # noqa: E731
    assert not any(p.get("aicser") for p in pages(admin).values())
    assert (pages(admin)["inbox"]["tool"], pages(admin)["reports"]["tool"], pages(admin)["automation"]["tool"]) == ("inbox", "reports", "automations")
    assert "automation" not in pages(viewer) and "reports" in pages(viewer)


@pytest.mark.parametrize("text, domain", [
    ("makara.sok@datacon.com", "datacon.com"), ("https://www.datacon.com/about?x=1", "datacon.com"),
    ("datacon.com", "datacon.com"), ("WWW.ABA-Bank.com.kh", "aba-bank.com.kh"), ("http://user@datacon.com:8443/", "datacon.com"),
    ("someone@gmail.com", None), ("hotmail.com", None), ("localhost", None), ("printer.local", None),
    ("192.168.1.10", None), ("", None), (None, None), ("not a site", None),
])
def test_a_company_domain_comes_from_a_website_or_a_work_email(text, domain):
    from src.modules.apps import crm

    assert crm.domain_of(text) == domain


@pytest.mark.parametrize("typed, kept", [
    ("datacon.com", "https://datacon.com"), ("www.datacon.com/about", "https://www.datacon.com/about"),
    ("https://datacon.com", "https://datacon.com"), ("http://datacon.com", "http://datacon.com"),
    ("  datacon.com  ", "https://datacon.com"), ("mailto:a@b.com", "mailto:a@b.com"), ("just words", "just words"),
])
def test_a_link_typed_without_https_gets_it(typed, kept):
    from src.modules.apps.records import normal_url

    assert normal_url(typed) == kept


async def test_a_contact_joins_the_company_of_their_work_email(env):
    from src.modules.apps import crm
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    me = Actor(user_id=USER, email=ME, org_admin=True)
    # The website is stored as typed people type it: no https:// needed.
    known = await S.write_record(app, "accounts", {"name": "DataCon Co., Ltd.", "website": "www.datacon.com"}, USER)
    assert known["website"] == "https://www.datacon.com"
    makara = await S.write_record(app, "contacts", {"full_name": "Makara Sok", "email": "makara.sok@datacon.com"}, USER)
    assert makara["account"] == known["id"]
    with pytest.raises(S.AppError, match="already has a company"):
        await crm.company_for_contact(app, makara["id"], USER, me)
    # An unknown domain makes the company, named from it, with its website (so its logo shows).
    dara = await S.write_record(app, "contacts", {"full_name": "Dara", "email": "dara@acme-foods.com.kh"}, USER)
    made = await crm.company_for_contact(app, dara["id"], USER, me)
    assert made["created"] and (made["account"]["name"], made["account"]["website"]) == ("Acme Foods", "https://acme-foods.com.kh")
    # A personal mailbox says nothing about where someone works.
    vanna = await S.write_record(app, "contacts", {"full_name": "Vanna", "email": "vanna@gmail.com"}, USER)
    with pytest.raises(S.AppError, match="personal mailbox"):
        await crm.company_for_contact(app, vanna["id"], USER, me)
    # A lead converted from a work email gives its new company the website too.
    lead = await S.write_record(app, "leads", {"name": "Sokha", "company": "Wing", "email": "sokha@wingmoney.com"}, USER)
    assert (await crm.convert_lead(app, lead["id"], USER, me))["account"]["website"] == "https://wingmoney.com"


async def test_the_mini_app_has_the_companys_logo_and_colour(env):
    from src.modules.apps import brand, experience
    from src.modules.apps.policy import Actor

    S, org, _ = env
    app = await _app(S, org, "crm")
    assert experience.layout_for(app, None)["brand"] == {"color": "teal", "logo": False, "business": {}}
    png = await S.save_file(app, "logo.png", "image/png", b"\x89PNG\r\n\x1a\n logo", USER)
    svg = await S.save_file(app, "logo.svg", "image/svg+xml", b"<svg/>", USER)
    with pytest.raises(Exception):  # pictures only: an SVG can carry script
        await brand.save(app, {"logo_file": svg["id"]}, None)
    with pytest.raises(Exception):
        await brand.save(app, {"color": "#ff00ff"}, None)
    await S.set_access(app, {"default_role": "editor"}, None)
    app = await S.load(str(app.id), org)
    with pytest.raises(Exception):  # admins only
        await brand.save(app, {"color": "blue"}, Actor(user_id=OTHER, email="rep@example.com"))
    assert await brand.save(app, {"color": "violet", "logo_file": png["id"]}, None) == {
        "color": "violet", "logo": True, "logo_file": png["id"], "business": {}}
    app = await S.load(str(app.id), org)
    assert experience.layout_for(app, None)["brand"] == {"color": "violet", "logo": True, "logo_file": png["id"], "business": {}}
    assert await brand.save(app, {"logo_file": None}, None) == {"color": "violet", "logo": False, "business": {}}


async def test_quotes_and_invoices_print_the_sellers_business_details(env):
    from src.modules.apps import brand, experience

    S, org, _ = env
    app = await _app(S, org, "crm")
    saved = await brand.save(app, {"business": {
        "name": "  Gateway Store ", "address": "12 Street 51, Phnom Penh", "email": "", "unknown": "dropped",
        "payment_info": "ABA 000 123 456"}}, None)
    assert saved["business"] == {"name": "Gateway Store", "address": "12 Street 51, Phnom Penh", "payment_info": "ABA 000 123 456"}
    app = await S.load(str(app.id), org)
    assert experience.layout_for(app, None)["brand"]["business"]["name"] == "Gateway Store"
    assert (await brand.save(app, {"color": "blue"}, None))["business"]["name"] == "Gateway Store"  # untouched
    with pytest.raises(Exception):
        await brand.save(app, {"business": {"name": "x" * 500}}, None)
    assert (await brand.save(app, {"business": {}}, None))["business"] == {}


async def test_a_task_status_and_its_done_box_always_agree(env):
    S, org, _ = env
    app = await _app(S, org, "crm")
    task = await S.write_record(app, "activities", {"subject": "Send the proposal"}, USER)
    assert task["status"] == "To do" and task["done"] is False
    moved = await S.write_record(app, "activities", {"status": "In progress"}, USER, record_id=task["id"])
    assert moved["done"] is False and moved["done_at"] is None
    done = await S.write_record(app, "activities", {"status": "Done"}, USER, record_id=task["id"])  # dragged to Done
    assert done["done"] is True and done["done_at"] is not None
    undone = await S.write_record(app, "activities", {"done": False}, USER, record_id=task["id"])  # unticked
    assert undone["status"] == "To do" and undone["done_at"] is None
    logged = await S.write_record(app, "activities", {"subject": "Called Dara", "done": True}, USER)  # logged as done
    assert logged["status"] == "Done"
    await S.bulk_update(app, "activities", [task["id"]], {"done": True}, USER)
    assert (await S.get_record(app, "activities", task["id"]))["status"] == "Done"


async def test_an_older_crm_gets_the_task_board_and_its_done_tasks_land_in_done(env):
    import copy

    import sqlalchemy as sa

    from src.modules.apps import experience, upgrade

    S, org, engine = env
    old = copy.deepcopy(suites.CRM_SALES)
    for e in old["entities"]:
        if e["name"] == "activities":
            e["fields"] = [f for f in e["fields"] if f["name"] != "status"]
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=old)
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE app_definitions SET template = 'crm' WHERE id = :i"), {"i": made["id"]})
    app = await S.load(made["id"], org)
    open_task = await S.write_record(app, "activities", {"subject": "Visit"}, USER)
    done_task = await S.write_record(app, "activities", {"subject": "Called", "done": True}, USER)
    layout = experience.layout_for(app, None)
    assert layout["entities"]["activities"]["board"] is None and layout["upgrade_fields"] == ["activities.status"]
    assert not layout["needs_upgrade"] and upgrade.available(app)  # the app still opens; the board offers the upgrade

    await upgrade.apply(made["id"], org, USER, app.version)
    app = await S.load(made["id"], org)
    assert not upgrade.available(app) and experience.layout_for(app, None)["entities"]["activities"]["board"]["field"] == "status"
    assert (await S.get_record(app, "activities", open_task["id"]))["status"] == "To do"
    assert (await S.get_record(app, "activities", done_task["id"]))["status"] == "Done"


async def test_a_quote_names_its_tax_and_an_older_crm_gets_the_new_labels(env):
    import copy

    import sqlalchemy as sa

    from src.modules.apps import crm, experience, upgrade

    S, org, engine = env
    old = copy.deepcopy(suites.CRM_SALES)
    for e in old["entities"]:
        if e["name"] in ("quotes", "invoices"):
            e["fields"] = [f for f in e["fields"] if f["name"] != "tax_name"]
            for f in e["fields"]:
                if f["name"] == "khqr_link":
                    f["label"] = "KHQR payment link"
                    f.pop("help", None)
                if f["name"] == "vat_rate":
                    f["label"] = "VAT %"
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=old)
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE app_definitions SET template = 'crm' WHERE id = :i"), {"i": made["id"]})
    app = await S.load(made["id"], org)
    assert {"quotes.tax_name", "invoices.tax_name"} <= set(experience.missing_fields(app)) and upgrade.available(app)
    await upgrade.apply(made["id"], org, USER, app.version)
    app = await S.load(made["id"], org)
    fields = {(e["name"], f["name"]): f for e in app.spec["entities"] for f in e["fields"]}
    assert fields[("quotes", "khqr_link")]["label"] == "Payment link" and fields[("invoices", "vat_rate")]["label"] == "Tax %"
    assert not experience.missing_fields(app)

    acc = await S.write_record(app, "accounts", {"name": "Koala Pty"}, USER)
    quote = await S.write_record(app, "quotes", {"number": "Q-1", "account": acc["id"], "issued_on": "2026-12-01",
                                                 "tax_name": "GST", "vat_rate": 10}, USER)
    assert (await S.get_record(app, "quotes", quote["id"]))["tax_name"] == "GST"
    await S.write_record(app, "quote_lines", {"quote": quote["id"], "description": "Design", "unit_price": 100}, USER)
    invoice = (await crm.quote_to_invoice(app, quote["id"], USER, None))["invoice"]
    assert invoice["tax_name"] == "GST" and float(invoice["total"]) == 110


async def test_files_are_shown_only_when_they_are_what_they_say_and_come_from_s3_when_it_holds_them(env, monkeypatch):
    """A record's file opens in the browser only when it is a picture, a video, a PDF or plain text — checked from its
    bytes; an SVG, a page or a file named .png that isn't one is only ever saved. With S3 the browser gets a short-lived
    link straight to the bucket, carrying the type and disposition to answer with."""
    from src.modules.apps import records as R

    S, org, _ = env
    app = await _app(S, org, "crm")
    png = await S.save_file(app, "photo.png", "image/png", b"\x89PNG\r\n\x1a\n pixels", USER)
    pdf = await S.save_file(app, "quote.pdf", "application/pdf", b"%PDF-1.7 quote", USER)
    note = await S.save_file(app, "notes.txt", "text/plain", "ឈ្មោះ notes".encode(), USER)
    svg = await S.save_file(app, "logo.svg", "image/svg+xml", b"<svg onload=alert(1)/>", USER)
    fake = await S.save_file(app, "cat.png", "image/png", b"<html><script>alert(1)</script>", USER)
    clip = await S.save_file(app, "clip.mp4", "video/mp4", b"\x00\x00\x00\x18ftypmp42\x00\x00\x00\x00", USER)
    fake_clip = await S.save_file(app, "clip.mp4", "video/mp4", b"<html>not a video", USER)

    shown = {k: await R.serve_file(app, f["id"], None, inline=True) for k, f in
             {"png": png, "pdf": pdf, "note": note, "svg": svg, "fake": fake, "clip": clip, "fake_clip": fake_clip}.items()}
    assert (shown["png"]["content_type"], shown["png"]["inline"]) == ("image/png", True)
    assert (shown["pdf"]["content_type"], shown["pdf"]["inline"]) == ("application/pdf", True)
    assert (shown["clip"]["content_type"], shown["clip"]["inline"]) == ("video/mp4", True)
    assert shown["note"]["content_type"].startswith("text/plain") and shown["note"]["inline"]
    for k in ("svg", "fake", "fake_clip"):
        assert (shown[k]["content_type"], shown[k]["inline"]) == ("application/octet-stream", False)
    assert (await R.serve_file(app, png["id"], None))["inline"] is False  # without inline: saved
    with pytest.raises(R.AppError):  # a logo is a picture or nothing
        await R.serve_file(app, pdf["id"], None, images_only=True)

    asked = {}

    class S3:
        async def signed_url(self, key, project_id, *, filename, content_type, inline, expires=900):
            asked.update(filename=filename, content_type=content_type, inline=inline)
            return "https://bucket.s3.example/key?X-Amz-Signature=x"

    monkeypatch.setattr(R, "_blobs", lambda: S3())
    assert (await R.serve_file(app, pdf["id"], None, inline=True))["url"].startswith("https://bucket.s3.example/")
    assert asked == {"filename": "quote.pdf", "content_type": "application/pdf", "inline": True}
    await R.serve_file(app, svg["id"], None, inline=True)
    assert asked["content_type"] == "application/octet-stream" and asked["inline"] is False

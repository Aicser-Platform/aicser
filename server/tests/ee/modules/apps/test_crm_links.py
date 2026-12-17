"""The CRM's links: leads, contacts, companies and deals point at the same records whichever way they're written, and a
CRM installed before leads linked to companies is upgraded without losing a link or a typed name."""

import pytest
import sqlalchemy as sa

from src.modules.apps import crm, experience, upgrade
from src.modules.apps.policy import Actor
from src.modules.apps.spec import TEMPLATES

from tests.ee.modules.apps.test_crm import OLD_CRM
from tests.ee.modules.apps.test_platform import USER, env  # noqa: F401 - the database fixture


@pytest.mark.parametrize("fields, alias", [
    ([("company_link", None, "accounts")], "company_link"),
    ([("new_field", "Company", "accounts")], "new_field"),
    ([("company", None, "accounts")], "company"),
    ([("referred_by", "Referred by", "accounts")], None),  # a link to Companies that isn't the lead's company
    ([("company_1", None, "accounts"), ("customer", None, "accounts")], None),  # unclear: nothing is guessed
    ([("account", "Company", "accounts"), ("company", None, None)], None),
])
def test_only_a_link_named_as_the_company_is_taken_for_it(fields, alias):
    assert crm.company_alias(fields) == alias


async def _app(S, org):
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, template="crm")
    return await S.load(made["id"], org)


async def test_a_lead_and_its_company_stay_the_same_company(env):  # noqa: F811
    S, org, _ = env
    app = await _app(S, org)

    async def add(entity, **v):
        return await S.write_record(app, entity, v, USER)

    async def change(entity, rec, **v):
        return await S.write_record(app, entity, v, USER, rec["id"])

    acme, beta = await add("accounts", name="Acme Co"), await add("accounts", name="Beta")
    picked = await add("leads", name="Picked", account=acme["id"])
    assert picked["company"] == "Acme Co"  # alerts and exports read the name
    typed = await add("leads", name="Typed", company=" acme co ")
    assert (typed["account"], typed["company"]) == (acme["id"], "Acme Co")
    free = await add("leads", name="Free", company="Not here yet")
    assert (free["account"], free["company"]) == (None, "Not here yet")
    # Typing over the name moves the link, or lets go of it; picking again fills the name.
    assert (await change("leads", typed, company="Beta"))["account"] == beta["id"]
    assert (await change("leads", typed, company="Somebody else"))["account"] is None
    assert (await change("leads", typed, account=acme["id"]))["company"] == "Acme Co"
    cleared = await change("leads", typed, account=None)
    assert (cleared["account"], cleared["company"]) == (None, None)
    # A renamed company keeps its leads; saving something else on the lead doesn't cut the link.
    await change("accounts", acme, name="Acme Holdings")
    assert (await change("leads", picked, need="A quote"))["account"] == acme["id"]
    await S.bulk_update(app, "leads", [picked["id"], free["id"]], {"account": beta["id"]}, USER)
    assert {(await S.get_record(app, "leads", x["id"]))["company"] for x in (picked, free)} == {"Beta"}


async def test_people_of_one_work_domain_join_one_company(env):  # noqa: F811
    S, org, _ = env
    app = await _app(S, org)

    async def person(email, **v):
        return (await S.write_record(app, "contacts", {"full_name": email, "email": email, **v}, USER))["account"]

    acme = await S.write_record(app, "accounts", {"name": "Acme", "website": "www.acme.example.com"}, USER)
    other = await S.write_record(app, "accounts", {"name": "Other"}, USER)
    assert await person("anna@acme.example.com") == await person("Ben@ACME.example.com") == acme["id"]
    assert await person("cara@acme.example.com", account=other["id"]) == other["id"]  # a person's choice stays
    assert await person("solo@gmail.com") is None and await person("x@notacme.example.com") is None
    out = await S.import_records(app, "contacts", [{"full_name": "Dara", "email": "dara@acme.example.com"},
                                                   {"full_name": "Eng", "email": "eng@acme.example.com"}], USER,
                                 dry_run=False, mode="insert", key=None)
    assert out["written"] == 2
    joined = await S.list_records(app, "contacts", conditions=[{"field": "account", "op": "eq", "value": acme["id"]}])
    assert len(joined["records"]) == 4
    await S.write_record(app, "accounts", {"name": "Acme Asia", "website": "acme.example.com"}, USER)
    assert await person("fay@acme.example.com") is None  # two companies use it: nobody guesses


async def test_a_deal_takes_its_contacts_company(env):  # noqa: F811
    S, org, _ = env
    app = await _app(S, org)
    acme = await S.write_record(app, "accounts", {"name": "Acme"}, USER)
    beta = await S.write_record(app, "accounts", {"name": "Beta"}, USER)
    anna = await S.write_record(app, "contacts", {"full_name": "Anna", "account": acme["id"]}, USER)
    deal = await S.write_record(app, "deals", {"title": "POS", "contact": anna["id"]}, USER)
    assert deal["account"] == acme["id"]
    with pytest.raises(S.AppError, match="from the selected company"):
        await S.write_record(app, "deals", {"account": beta["id"]}, USER, deal["id"])
    moved = await S.write_record(app, "deals", {"account": beta["id"], "contact": None}, USER, deal["id"])
    assert (moved["account"], moved["contact"]) == (beta["id"], None)
    # Someone who can't see the contact can still change the deal's company.
    deal = await S.write_record(app, "deals", {"account": acme["id"], "contact": anna["id"]}, USER, deal["id"])
    await S.set_access(app, {"default_role": "editor", "rules": {"contacts": {"read": "own", "owner_field": "owner_email"}}}, None)
    app = await S.load(str(app.id), org)
    rep = Actor(user_id="44444444-4444-4444-4444-444444444444", email="rep@example.com")
    again = await S.write_record(app, "deals", {"account": beta["id"]}, rep.user_id, deal["id"], actor=rep)
    assert again["account"] == beta["id"]


async def test_converting_reuses_the_people_and_companies_already_there(env):  # noqa: F811
    S, org, _ = env
    app = await _app(S, org)
    acme = await S.write_record(app, "accounts", {"name": "Acme"}, USER)
    anna = await S.write_record(app, "contacts", {"full_name": "Anna", "email": "anna@acme.example.com"}, USER)
    lead = await S.write_record(app, "leads", {"name": "Anna", "company": "acme", "email": "Anna@acme.example.com"}, USER)
    out = await crm.convert_lead(app, lead["id"], USER, None)
    assert (out["contact"]["id"], out["contact"]["account"]) == (anna["id"], acme["id"])
    assert (out["deal"]["account"], out["deal"]["contact"], out["deal"]["title"]) == (acme["id"], anna["id"], "Acme")
    assert (out["lead"]["account"], out["lead"]["contact"], out["lead"]["deal"]) == (acme["id"], anna["id"], out["deal"]["id"])
    # Qualified without a deal yet; a person on their own has no company.
    solo = await S.write_record(app, "leads", {"name": "Solo", "email": "solo@gmail.com"}, USER)
    out = await crm.convert_lead(app, solo["id"], USER, None, create_deal=False)
    assert out["deal"] is None and out["account"] is None and out["lead"]["contact"] == out["contact"]["id"]
    # The person works somewhere else: it asks, and leaves nothing behind.
    await S.write_record(app, "accounts", {"name": "Beta"}, USER)
    clash = await S.write_record(app, "leads", {"name": "Anna", "company": "Beta", "email": "anna@acme.example.com"}, USER)
    with pytest.raises(S.AppError, match="another company"):
        await crm.convert_lead(app, clash["id"], USER, None)
    assert (await S.get_record(app, "leads", clash["id"]))["status"] == "New"
    assert len((await S.list_records(app, "deals"))["records"]) == 1


async def test_a_leads_email_links_it_to_who_is_already_there(env):  # noqa: F811
    S, org, _ = env
    app = await _app(S, org)

    async def lead(email, **v):
        return await S.write_record(app, "leads", {"name": email, "email": email, **v}, USER)

    async def count(entity):
        return len((await S.list_records(app, entity))["records"])

    acme = await S.write_record(app, "accounts", {"name": "Acme", "website": "acme.example.com"}, USER)
    beta = await S.write_record(app, "accounts", {"name": "Beta"}, USER)
    anna = await S.write_record(app, "contacts", {"full_name": "Anna", "email": "anna@acme.example.com"}, USER)
    vic = await S.write_record(app, "contacts", {"full_name": "Vic", "email": "vic@gmail.com", "account": beta["id"]}, USER)
    known = await lead("Anna@acme.example.com")
    assert (known["contact"], known["account"], known["company"]) == (anna["id"], acme["id"], "Acme")
    colleague = await lead("new@acme.example.com")
    assert (colleague["contact"], colleague["account"]) == (None, acme["id"])
    assert (await lead("vic@gmail.com"))["account"] == beta["id"]  # a personal email, but we know them
    typed = await lead("other@acme.example.com", company="Somebody else")
    assert (typed["account"], typed["company"]) == (None, "Somebody else")  # what a person typed stays
    # The contact follows a corrected email.
    fixed = await S.write_record(app, "leads", {"email": "ben@acme.example.com"}, USER, known["id"])
    assert (fixed["contact"], fixed["account"]) == (None, acme["id"])
    # Nothing new is made from an enquiry; converting it makes the company, from the work email.
    before = await count("accounts"), await count("contacts")
    fresh = await lead("makara@data-ticon.example.com")
    assert (fresh["contact"], fresh["account"]) == (None, None) and (await count("accounts"), await count("contacts")) == before
    out = await crm.convert_lead(app, fresh["id"], USER, None)
    assert (out["account"]["name"], out["account"]["website"]) == ("Data Ticon", "https://data-ticon.example.com")
    assert out["contact"]["account"] == out["deal"]["account"] == out["lead"]["account"] == out["account"]["id"]
    assert vic["account"] == beta["id"]


async def test_an_installed_crm_gets_the_links_and_keeps_what_people_chose(env):  # noqa: F811
    import copy

    S, org, engine = env
    spec = copy.deepcopy(OLD_CRM)
    table = {e["name"]: e["fields"] for e in spec["entities"]}
    table["leads"] += [{"name": "new_field", "label": "Company", "type": "relation", "relation": "accounts", "on_delete": "set_null"},
                       {"name": "referred_by", "type": "relation", "relation": "accounts", "on_delete": "set_null"}]
    table["accounts"].append({"name": "website", "type": "url"})
    table["contacts"].append({"name": "email", "type": "email"})
    made = await S.create_app(organization_id=org, project_id=None, user_id=USER, spec=spec)
    old = await S.load(made["id"], org)

    async def add(entity, **v):
        return await S.write_record(old, entity, v, USER)

    acme, beta = await add("accounts", name="Acme", website="acme.example.com"), await add("accounts", name="Beta")
    chosen = await add("leads", name="Chosen", company="Beta", new_field=acme["id"], referred_by=beta["id"])
    typed = await add("leads", name="Typed", company="beta ")
    unknown = await add("leads", name="Unknown", company="Gamma", referred_by=beta["id"])
    anna = await add("contacts", full_name="Anna", email="anna@acme.example.com")
    async with engine.begin() as conn:
        await conn.execute(sa.text("UPDATE app_definitions SET template = 'crm' WHERE id = :i"), {"i": made["id"]})
    old = await S.load(made["id"], org)
    assert upgrade.available(old)
    await upgrade.apply(made["id"], org, USER, old.version)
    app = await S.load(made["id"], org)

    async def account(entity, rec):
        return (await S.get_record(app, entity, rec["id"]))["account"]

    assert await account("leads", chosen) == acme["id"]  # the link they made, not the older text
    assert await account("leads", typed) == beta["id"]
    assert await account("leads", unknown) is None
    assert (await S.get_record(app, "leads", unknown["id"]))["company"] == "Gamma"
    assert await account("contacts", anna) == acme["id"]
    columns = experience.layout_for(app, None)["entities"]["leads"]["columns"]
    assert "account" in columns and "company" not in columns
    # Their own field and the standard one stay one link, whichever form saves it.
    moved = await S.write_record(app, "leads", {"new_field": beta["id"]}, USER, chosen["id"])
    assert (moved["account"], moved["new_field"], moved["referred_by"]) == (beta["id"], beta["id"], beta["id"])
    moved = await S.write_record(app, "leads", {"account": acme["id"]}, USER, chosen["id"])
    assert (moved["new_field"], moved["referred_by"], moved["company"]) == (acme["id"], beta["id"], "Acme")
    assert not upgrade.available(app)


def test_public_forms_ask_for_the_company_by_name():
    leads = next(e for e in TEMPLATES["crm"]["entities"] if e["name"] == "leads")
    company = next(f for f in leads["fields"] if f["name"] == "company")
    assert company.get("type", "text") == "text" and company["label"] == "Company name"

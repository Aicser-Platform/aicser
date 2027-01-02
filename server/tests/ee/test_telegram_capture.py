"""People from Telegram become CRM leads once, with only what Telegram gives and their own shared number."""
from __future__ import annotations

from types import SimpleNamespace
from typing import Any, Dict, List

import pytest

from src.modules.apps import records as R, suites
from src.modules.telegram import capture as C

APP_ID = "8f0e3c1a-2b4d-4c6e-9a1b-0c2d3e4f5a6b"


def _user(uid: int = 42, **kw: Any) -> Any:
    return SimpleNamespace(id=uid, first_name=kw.get("first", "Sokha"), last_name=kw.get("last"), username=kw.get("username", "sokha"),
                           is_bot=kw.get("is_bot", False), language_code=kw.get("lang", "en"))


class _Store:
    def __init__(self):
        self.d: Dict[str, str] = {}

    def reserve(self, k, v, ttl):
        if k in self.d:
            return False
        self.d[k] = v
        return True

    def get(self, k):
        return self.d.get(k)

    def put(self, k, v, ttl):
        self.d[k] = v

    def drop(self, k):
        self.d.pop(k, None)


@pytest.fixture
def crm(monkeypatch):
    app = SimpleNamespace(id=APP_ID, spec=suites.CRM_SALES, created_by="owner", deleted_at=None, access={})
    rows: Dict[str, List[Dict[str, Any]]] = {"leads": [], "contacts": []}

    async def get_app(app_id):
        return app if app_id == APP_ID else None

    async def list_records(app, entity, conditions=None, limit=100, **_):
        tg = conditions[0]["value"]
        return {"records": [r for r in rows.get(entity, []) if r.get("telegram_id") == tg][:limit]}

    async def write_record(app, entity, values, user_id, record_id=None, via=None, **_):
        if record_id:
            row = next(r for r in rows[entity] if r["id"] == record_id)
            row.update(values)
            return row
        row = {"id": f"r{len(rows.setdefault(entity, [])) + 1}", **values}
        rows[entity].append(row)
        return row

    store = _Store()
    from src.modules.apps import work

    async def no_email(uid):
        return None

    monkeypatch.setattr(work, "email_of", no_email)  # nobody to remind unless a test says so
    monkeypatch.setattr(C, "_app", get_app)
    monkeypatch.setattr(C, "STORE", store)
    monkeypatch.setattr(R, "list_records", list_records)
    monkeypatch.setattr(R, "write_record", write_record)
    monkeypatch.setattr("src.core.config.settings.SECRET_KEY", "test-secret", raising=False)
    return SimpleNamespace(rows=rows, store=store)


def test_campaign_codes_fit_telegram_and_cannot_be_forged():
    code = C.campaign_code(APP_ID, "New Year promo 2027!")
    assert len(C.campaign_code(APP_ID, "x" * 60, remind=True)) <= 64 and code.startswith("c_")
    assert C.read_campaign(code) == (APP_ID, "New-Year-promo-2027", False)
    assert C.read_campaign(C.campaign_code(APP_ID, "fair", remind=True)) == (APP_ID, "fair", True)
    other = C.campaign_code("11111111-2222-4333-8444-555555555555", "New-Year-promo-2027")
    assert C.read_campaign(code[:24] + other[24:32] + code[32:]) is None
    assert C.read_campaign(code[:-1] + "x") is None
    assert C.read_campaign(code[:32] + "r" + code[33:]) is None  # the reminder choice can't be switched on by hand
    assert C.read_campaign("c_short") is None and C.read_campaign("s_shop") is None


def test_a_person_has_only_what_telegram_gives():
    assert C.person(_user(last="Chan")) == {"name": "Sokha Chan", "telegram": "@sokha", "telegram_id": "42", "source": "Telegram"}
    assert C.person(_user(first=None, username=None))["name"] == "Telegram user"


@pytest.mark.asyncio
async def test_added_once_and_a_phone_only_fills_an_empty_one(crm):
    first = await C.add_lead(APP_ID, _user(), how="Joined Shop group", campaign="promo")
    assert first["added"] and crm.rows["leads"][0]["campaign"] == "promo" and crm.rows["leads"][0]["need"] == "Joined Shop group"
    again = await C.add_lead(APP_ID, _user(), how="Asked to join Shop group")
    assert not again["added"] and len(crm.rows["leads"]) == 1
    await C.add_lead(APP_ID, _user(), how="Shared a phone number", phone="+85512000000")
    await C.add_lead(APP_ID, _user(), how="Shared a phone number", phone="+85599999999")
    assert crm.rows["leads"][0]["phone"] == "+85512000000"


@pytest.mark.asyncio
async def test_a_known_contact_or_a_bot_is_not_added(crm):
    crm.rows["contacts"].append({"id": "c1", "telegram_id": "42"})
    assert (await C.add_lead(APP_ID, _user(), how="Joined"))["added"] is False
    assert await C.add_lead(APP_ID, _user(7, is_bot=True), how="Joined") is None
    assert await C.add_lead("another-app", _user(8), how="Joined") is None
    assert crm.rows["leads"] == []


def test_joined_only_when_someone_comes_in():
    m = lambda status, is_member=False: SimpleNamespace(status=status, is_member=is_member)  # noqa: E731
    assert C.joined(SimpleNamespace(old_chat_member=m("left"), new_chat_member=m("member")))
    assert C.joined(SimpleNamespace(old_chat_member=m("kicked"), new_chat_member=m("restricted", True)))
    assert not C.joined(SimpleNamespace(old_chat_member=m("member"), new_chat_member=m("administrator")))
    assert not C.joined(SimpleNamespace(old_chat_member=m("member"), new_chat_member=m("left")))


class _Msg:
    def __init__(self, user, contact=None, text=None):
        self.from_user, self.contact, self.text, self.replies = user, contact, text, []

    async def reply_text(self, text, reply_markup=None):
        self.replies.append((text, reply_markup))


@pytest.mark.asyncio
async def test_campaign_link_asks_once_then_keeps_only_their_own_number(crm):
    code = C.campaign_code(APP_ID, "fair")
    msg = _Msg(_user())
    assert await C.on_campaign_start(SimpleNamespace(message=msg), None, code)
    assert msg.replies[0][0] == C.WORDS["en"]["ask"] and crm.rows["leads"][0]["campaign"] == "fair"
    again = _Msg(_user())
    await C.on_campaign_start(SimpleNamespace(message=again), None, code)
    assert again.replies[0][0] == C.WORDS["en"]["ok"]  # asked once

    someone_else = _Msg(_user(), contact=SimpleNamespace(user_id=99, phone_number="+85511111111"))
    assert await C.on_contact(SimpleNamespace(message=someone_else), None)
    assert not crm.rows["leads"][0].get("phone")
    own = _Msg(_user(), contact=SimpleNamespace(user_id=42, phone_number="+85512345678"))
    assert await C.on_contact(SimpleNamespace(message=own), None)
    assert crm.rows["leads"][0]["phone"] == "+85512345678" and own.replies[0][0] == C.WORDS["en"]["thanks"]
    assert not await C.on_contact(SimpleNamespace(message=own), None)  # nothing pending any more


@pytest.mark.asyncio
async def test_a_link_that_is_not_ours_falls_through(crm):
    msg = _Msg(_user())
    assert not await C.on_campaign_start(SimpleNamespace(message=msg), None, "c_" + "A" * 40)
    assert msg.replies == [] and crm.rows["leads"] == []


def test_khmer_wording_for_khmer_users():
    assert C.words("km")["share"] == C.WORDS["km"]["share"] and C.words("en-US") == C.WORDS["en"]


@pytest.mark.asyncio
async def test_a_campaign_lead_reminds_the_owner_once(crm, monkeypatch):
    from src.modules.apps import work

    calls = []

    async def email_of(uid):
        return "owner@shop.kh"

    async def add_reminders(app, entity, record, to, title, text, **kw):
        calls.append((entity, to, title, kw.get("email")))
        return ["w1"]

    monkeypatch.setattr(work, "email_of", email_of)
    monkeypatch.setattr(work, "add_reminders", add_reminders)
    code = C.campaign_code(APP_ID, "fair", remind=True)
    await C.on_campaign_start(SimpleNamespace(message=_Msg(_user())), None, code)
    await C.on_campaign_start(SimpleNamespace(message=_Msg(_user())), None, code)
    await C.on_campaign_start(SimpleNamespace(message=_Msg(_user(7, first="Dara"))), None, C.campaign_code(APP_ID, "quiet"))
    await C.on_contact(SimpleNamespace(message=_Msg(_user(), contact=SimpleNamespace(user_id=42, phone_number="+85512345678"))), None)
    assert calls == [("leads", ["owner@shop.kh"], "Call Sokha", False)]


@pytest.mark.asyncio
async def test_joining_a_group_reminds_nobody(crm, monkeypatch):
    from src.modules.apps import work

    async def boom(*a, **k):
        raise AssertionError("no reminder for a join")

    monkeypatch.setattr(work, "add_reminders", boom)
    assert (await C.add_lead(APP_ID, _user(), how="Joined"))["added"]


@pytest.mark.asyncio
async def test_a_business_chat_makes_one_lead_and_one_activity_a_day(crm, monkeypatch):
    async def on(org):
        return APP_ID

    monkeypatch.setattr(C, "business_app", on)
    crm.rows["activities"] = []
    msg = SimpleNamespace(from_user=_user(), text="Do you deliver to Siem Reap?", caption=None)
    first = await C.from_business("o1", "Dara", msg)
    await C.from_business("o1", "Dara", SimpleNamespace(from_user=_user(), text="Hello again", caption=None))
    assert first["added"] and len(crm.rows["leads"]) == 1 and crm.rows["leads"][0]["need"] == "Wrote to Dara on Telegram"
    (act,) = crm.rows["activities"]
    assert act["kind"] == "Telegram" and act["notes"] == "Do you deliver to Siem Reap?" and act["lead"] == crm.rows["leads"][0]["id"]


@pytest.mark.asyncio
async def test_a_business_chat_with_a_known_contact_logs_on_the_contact(crm, monkeypatch):
    async def on(org):
        return APP_ID

    monkeypatch.setattr(C, "business_app", on)
    crm.rows["activities"] = []
    crm.rows["contacts"].append({"id": "c9", "telegram_id": "42"})
    await C.from_business("o1", "Dara", SimpleNamespace(from_user=_user(), text="Hi", caption=None))
    assert crm.rows["leads"] == [] and crm.rows["activities"][0]["contact"] == "c9"


@pytest.mark.asyncio
async def test_business_capture_is_off_until_chosen(crm, monkeypatch):
    async def off(org):
        return None

    monkeypatch.setattr(C, "business_app", off)
    assert await C.from_business("o1", "Dara", SimpleNamespace(from_user=_user(), text="Hi", caption=None)) is None
    assert crm.rows["leads"] == []


def _group(**kw):
    return SimpleNamespace(status="on", internal=False, capture_app_id=APP_ID, capture_as="lead", title="Shop", **kw)


@pytest.mark.asyncio
async def test_a_partners_group_adds_contacts_and_a_team_group_adds_nobody(crm, monkeypatch):
    rows = {"g": _group()}

    async def find(chat_id):
        return rows["g"]

    monkeypatch.setattr("src.modules.telegram.groups.find", find)
    m = lambda status: SimpleNamespace(status=status, is_member=False)  # noqa: E731
    joined = lambda u: SimpleNamespace(chat_member=SimpleNamespace(  # noqa: E731
        chat=SimpleNamespace(id=1), old_chat_member=m("left"), invite_link=None,
        new_chat_member=SimpleNamespace(status="member", is_member=True, user=u)))
    rows["g"] = _group()
    rows["g"].capture_as = "contact"
    await C.on_member(joined(_user(1, first="Partner")), None)
    assert crm.rows["contacts"][0]["role"] == "Partner" and crm.rows["leads"] == []
    rows["g"] = _group()
    rows["g"].internal = True
    await C.on_member(joined(_user(2, first="Colleague")), None)
    assert len(crm.rows["contacts"]) == 1 and crm.rows["leads"] == []
    rows["g"] = _group()
    await C.on_member(joined(_user(3, first="Customer")), None)
    assert crm.rows["leads"][0]["name"] == "Customer"

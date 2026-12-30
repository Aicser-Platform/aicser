"""Shop consent: reminders and offers only for customers who said Yes, asked once, answered only by them."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

from src.modules.apps import commerce_automation as CA
from src.modules.apps import consent as C
from src.modules.apps.spec import TEMPLATES
from src.modules.apps.suites import CRM_SALES
from src.shared.middleware.idempotency import STORE


def _fields(template, entity):
    return {f["name"]: f for e in template["entities"] if e["name"] == entity for f in e["fields"]}


def test_consent_starts_off_and_telegram_has_its_own_id():
    shop = _fields(TEMPLATES["shop"], "customers")
    assert shop["offers"]["default"] == "Not asked" and shop["offers"]["choices"] == ["Not asked", "Yes", "No"]
    contacts = _fields(CRM_SALES, "contacts")
    assert contacts["marketing_opt_in"]["default"] is False
    assert {"consent_source", "consent_at", "telegram_id"} <= set(contacts)
    assert "telegram_id" in _fields(CRM_SALES, "leads")


def test_only_yes_counts_as_agreed():
    assert C.agreed({"offers": "Yes"})
    assert not C.agreed({"offers": "No"}) and not C.agreed({"offers": "Not asked"}) and not C.agreed({})


def test_the_question_fits_telegrams_button_limit():
    markup = C.question_markup("a" * 36, "b" * 36, "123456789", "km")
    for button in markup["inline_keyboard"][0]:
        assert len(button["callback_data"].encode()) <= 64 and button["callback_data"].startswith(C.PREFIX)


@pytest.mark.asyncio
async def test_only_the_customer_can_answer_and_only_once():
    markup = C.question_markup("00000000-0000-0000-0000-000000000001", "c-1", "42", "en")
    yes = markup["inline_keyboard"][0][0]["callback_data"]
    app = SimpleNamespace(id="00000000-0000-0000-0000-000000000001", name="Sokha Mart", created_by="u-1", deleted_at=None)

    class _Db:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, _model, _id):
            return app

    written = AsyncMock(return_value={})
    with patch("src.db.session.async_session", lambda: _Db()), \
            patch("src.modules.apps.records.write_record", written), \
            patch("src.modules.apps.shop.merchant", AsyncMock(return_value={"trading_name": "Sokha Mart"})):
        assert await C.answer(yes, 99) == C.WORDS["en"]["gone"]  # someone else
        written.assert_not_called()
        said = await C.answer(yes, 42)
        assert said == "Thanks! Sokha Mart will remind you now and then."
        values = written.call_args.args[2]
        assert values["offers"] == "Yes" and values["offers_answered_at"]
        assert await C.answer(yes, 42) == C.WORDS["en"]["gone"]  # pressed twice


@pytest.mark.asyncio
async def test_ask_once_per_customer():
    app = SimpleNamespace(id="app-1")
    customer = {"id": "c-9", "telegram_id": "77", "offers": "Not asked"}
    STORE.drop("shop-consent-asked:app-1:c-9")
    sent = AsyncMock(return_value=True)
    with patch.object(C, "unanswered", lambda _a, _c: True), patch("src.shared.deliver.telegram_to_chat", sent):
        assert await C.ask_once(app, customer, "Shop", "en") is True
        assert await C.ask_once(app, customer, "Shop", "en") is False
    assert sent.await_count == 1


@pytest.mark.asyncio
async def test_reorder_reminders_skip_customers_who_did_not_agree():
    app = SimpleNamespace(id="app-2", name="Shop")
    lapsed = [{"name": "Dara"}, {"name": "Vanna"}]
    people = {"Dara": {"telegram_id": "1", "offers": "Yes"}, "Vanna": {"telegram_id": "2", "offers": "Not asked"}}

    async def list_records(_app, _entity, conditions=None, limit=1):
        return {"records": [people[conditions[0]["value"]]]}

    sent = AsyncMock(return_value=True)
    for tg in ("1", "2"):
        STORE.drop(f"shop-reorder-nudge:app-2:{tg}")
    with patch.object(CA.SH, "merchant", AsyncMock(return_value={})), \
            patch.object(CA.SH, "summary", AsyncMock(return_value={"customers": {"lapsed_regulars": lapsed}})), \
            patch.object(CA.O, "link_code", AsyncMock(return_value="code")), \
            patch.object(CA.R, "list_records", list_records), \
            patch("src.modules.telegram.storefront_chat._mini_app_url", lambda _c: None), \
            patch("src.shared.deliver.telegram_to_chat", sent):
        out = await CA.send_lapsed_reorder_nudges(app)
    assert out == {"eligible": 2, "sent": 1, "not_agreed": 1}
    assert sent.await_args.args[0] == "1"

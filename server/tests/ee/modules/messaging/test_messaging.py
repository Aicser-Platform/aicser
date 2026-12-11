"""Messaging: whether a message may go out (policy.py), and what each app's webhook says (adapters)."""

import hashlib
import hmac
from datetime import datetime, timedelta, timezone

from src.modules.messaging import policy as P
from src.modules.messaging.adapters import meta, meta_pages, telegram, whatsapp

NOW = datetime(2026, 12, 11, 12, 0, tzinfo=timezone.utc)


def _f(**kw):
    return P.Facts(**{"provider": "whatsapp", "last_inbound_at": NOW - timedelta(hours=1), **kw})


def test_a_reply_inside_the_window_goes():
    assert P.decide(_f(), NOW).ok


def test_after_24_hours_whatsapp_needs_a_template_and_messenger_waits():
    late = NOW - timedelta(hours=25)
    d = P.decide(_f(last_inbound_at=late), NOW)
    assert d.verdict == "blocked" and d.code == "template_needed"
    assert P.decide(_f(last_inbound_at=late, template=True), NOW).ok
    assert P.decide(_f(provider="messenger", last_inbound_at=late), NOW).code == "window_closed"
    assert P.decide(_f(provider="telegram", last_inbound_at=None), NOW).ok


def test_people_who_said_stop_get_replies_but_no_updates_or_offers():
    assert P.decide(_f(opted_out=True), NOW).ok
    assert P.decide(_f(opted_out=True, purpose="update"), NOW).code == "opted_out"
    assert P.decide(_f(blocked=True), NOW).code == "contact_blocked"


def test_campaigns_need_consent_and_a_template():
    assert P.decide(_f(purpose="campaign", template=True), NOW).code == "no_consent"
    assert P.decide(_f(purpose="campaign", consent=True), NOW).code == "template_needed"
    assert P.decide(_f(purpose="campaign", consent=True, template=True), NOW).ok


def test_limits_switches_and_agents():
    assert P.decide(_f(sent_this_month=100, monthly_limit=100), NOW).code == "limit"
    assert P.decide(_f(account_on=False), NOW).code == "paused"
    assert P.decide(_f(integration_allowed=False), NOW).code == "integration"
    assert P.decide(_f(by_agent=True), NOW).verdict == "approve"
    assert P.decide(_f(by_agent=True, agent_may_send=True), NOW).ok


def test_buttons_fit_the_app():
    many = [("a", "Place this order now please"), ("b", "Change"), ("c", "Cancel"), ("d", "More")]
    wa = P.fit_buttons("whatsapp", many)
    assert len(wa) == 3 and len(wa[0][1]) <= 20 and wa[0][1].endswith("…")
    assert len(P.fit_buttons("telegram", many)) == 4


def test_stop_words():
    assert P.stop_word("STOP") == "stop" and P.stop_word("ឈប់") == "stop" and P.stop_word("start") == "start"
    assert P.stop_word("please stop sending me the wrong size") is None


def test_whatsapp_webhook():
    body = {"object": "whatsapp_business_account", "entry": [{"changes": [{"value": {
        "metadata": {"phone_number_id": "111"}, "contacts": [{"wa_id": "85512345678", "profile": {"name": "Dara"}}],
        "messages": [{"from": "85512345678", "id": "wamid.1", "type": "text", "text": {"body": "2 Coke"}},
                     {"from": "85512345678", "id": "wamid.2", "type": "interactive",
                      "interactive": {"type": "button_reply", "button_reply": {"id": "shop:ok", "title": "Place order"}}},
                     {"from": "85512345678", "id": "wamid.3", "type": "image", "image": {"id": "m1", "mime_type": "image/jpeg"}}],
        "statuses": [{"id": "wamid.9", "status": "delivered", "recipient_id": "85512345678", "pricing": {"billable": True}}]}}]},
        {"changes": [{"field": "smb_message_echoes", "value": {"metadata": {"phone_number_id": "111"},
                                                               "message_echoes": [{"from": "111", "to": "85512345678", "id": "wamid.e",
                                                                                   "type": "text", "text": {"body": "On my way"}}]}}]}]}
    got = whatsapp.parse(body)
    kinds = [g.kind for g in got]
    assert kinds == ["text", "button", "image", "status", "echo"]
    assert got[0].name == "Dara" and got[0].phone == "+85512345678" and got[0].text == "2 Coke"
    assert got[1].button_id == "shop:ok" and got[2].media["id"] == "m1"
    assert got[3].billable is True and got[4].sender_id == "85512345678" and got[4].text == "On my way"
    assert whatsapp.parse({"object": "page"}) == []


def test_messenger_and_instagram_webhooks():
    body = {"object": "instagram", "entry": [{"id": "IG1", "messaging": [
        {"sender": {"id": "U1"}, "recipient": {"id": "IG1"}, "message": {"mid": "m1", "text": "price?"}},
        {"sender": {"id": "IG1"}, "recipient": {"id": "U1"}, "message": {"mid": "m2", "text": "100", "is_echo": True}},
        {"sender": {"id": "U1"}, "recipient": {"id": "IG1"}, "postback": {"mid": "m3", "title": "Yes", "payload": "yes"}}]}]}
    got = meta_pages.parse(body)
    assert [(g.kind, g.sender_id) for g in got] == [("text", "U1"), ("echo", "U1"), ("button", "U1")]


def test_own_telegram_bot_reads_private_chats_only():
    assert telegram.parse({"message": {"message_id": 5, "chat": {"id": 9, "type": "private"}, "from": {"first_name": "Sok"},
                                       "text": "hello"}}, "bot")[0].text == "hello"
    assert telegram.parse({"message": {"message_id": 5, "chat": {"id": -9, "type": "group"}, "text": "hi"}}, "bot") == []
    cb = telegram.parse({"callback_query": {"id": "1", "data": "mb:shop:ok", "from": {}, "message": {"chat": {"id": 9, "type": "private"}}}}, "bot")
    assert cb[0].button_id == "shop:ok"


def test_meta_signature():
    raw = b'{"object":"page"}'
    good = "sha256=" + hmac.new(b"s3cret", raw, hashlib.sha256).hexdigest()
    assert meta.signed(raw, good, "s3cret")
    assert not meta.signed(raw, good, "other") and not meta.signed(raw, None, "s3cret") and not meta.signed(raw, good, "")

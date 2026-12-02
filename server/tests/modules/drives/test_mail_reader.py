"""Mail and calendar reader: Gmail and Outlook answers become one plain shape (mock transport, no network)."""

import base64
import json

import httpx
import pytest

from src.modules.drives import mail as M


def _b64(text: str) -> str:
    return base64.urlsafe_b64encode(text.encode()).decode().rstrip("=")


def _client(monkeypatch, handler):
    real = httpx.AsyncClient

    def factory(*args, **kwargs):
        kwargs["transport"] = httpx.MockTransport(handler)
        return real(*args, **kwargs)

    monkeypatch.setattr(M.httpx, "AsyncClient", factory)


GMAIL_MSG = {
    "id": "m1", "internalDate": "1763600000000", "snippet": "Invoice &amp; receipt",
    "payload": {"headers": [{"name": "Subject", "value": "Invoice 42"}, {"name": "From", "value": "Shop <a@shop.test>"},
                            {"name": "To", "value": "me@co.test"}],
                "mimeType": "multipart/mixed", "parts": [
                    {"mimeType": "multipart/alternative", "parts": [
                        {"mimeType": "text/html", "body": {"data": _b64("<p>Hello <b>there</b></p><script>x()</script>")}}]},
                    {"mimeType": "application/pdf", "filename": "inv.pdf", "body": {"attachmentId": "att1", "size": 1200}}]},
}


@pytest.mark.asyncio
async def test_gmail_message_reads_html_as_text_and_lists_attachments(monkeypatch):
    def handler(req: httpx.Request):
        if req.url.path.endswith("/attachments/att1"):
            return httpx.Response(200, json={"data": _b64("%PDF-1.4")})
        return httpx.Response(200, json=GMAIL_MSG)

    _client(monkeypatch, handler)
    box = M.build("gmail", "tok")
    msg = await box.message("m1")
    assert msg["subject"] == "Invoice 42" and msg["from"] == "Shop <a@shop.test>" and msg["to"] == "me@co.test"
    assert msg["text"] == "Hello there" and msg["snippet"] == "Invoice & receipt"
    assert msg["attachments"] == [{"id": "att1", "name": "inv.pdf", "mime": "application/pdf", "size": 1200}]
    name, data, mime = await box.attachment("m1", "att1")
    assert (name, data, mime) == ("inv.pdf", b"%PDF-1.4", "application/pdf")
    with pytest.raises(M.MailError):
        await box.attachment("m1", "not-there")


@pytest.mark.asyncio
async def test_outlook_events_skip_cancelled_and_read_utc(monkeypatch):
    seen = {}

    def handler(req: httpx.Request):
        seen["prefer"] = req.headers.get("Prefer")
        return httpx.Response(200, json={"value": [
            {"id": "e1", "subject": "Standup", "start": {"dateTime": "2026-11-21T02:00:00.0000000"},
             "end": {"dateTime": "2026-11-21T02:15:00.0000000"}, "isAllDay": False, "location": {"displayName": "Room 1"},
             "organizer": {"emailAddress": {"address": "lead@co.test"}}, "attendees": [{}, {}],
             "onlineMeeting": {"joinUrl": "https://teams.test/j"}},
            {"id": "e2", "subject": "Gone", "isCancelled": True, "start": {}, "end": {}}]})

    _client(monkeypatch, handler)
    events = await M.build("outlook", "tok").events(1)
    assert seen["prefer"] == 'outlook.timezone="UTC"'
    assert events == [{"id": "e1", "title": "Standup", "start": "2026-11-21T02:00:00+00:00", "end": "2026-11-21T02:15:00+00:00",
                       "all_day": False, "location": "Room 1", "organizer": "lead@co.test", "attendees": 2,
                       "online_url": "https://teams.test/j", "link": None}]


@pytest.mark.asyncio
async def test_expired_sign_in_says_so(monkeypatch):
    _client(monkeypatch, lambda req: httpx.Response(401, json={}))
    with pytest.raises(M.MailError, match="expired"):
        await M.build("outlook", "tok").messages("invoice")


def test_only_mail_providers_build():
    with pytest.raises(M.MailError):
        M.build("onedrive", "tok")

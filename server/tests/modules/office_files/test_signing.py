"""A signing request names each party, whose turn it is, and the consent they confirmed."""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from src.modules.office_files.signing import (
    DISCLOSURES,
    accept_disclosure,
    clean_party,
    code_matches,
    finish,
    mask_email,
    new_code,
    open_turns,
    plain_text,
)


def _party(position: int, status: str) -> dict:
    return {"position": position, "status": status}


def test_in_order_only_the_first_waiting_person_can_act():
    parties = [_party(0, "pending"), _party(1, "pending"), _party(2, "pending")]
    open_turns(parties, "sequential")
    assert [p["status"] for p in parties] == ["current", "pending", "pending"]
    parties[0]["status"] = "signed"
    assert finish(parties, "sequential") == "sent"
    assert [p["status"] for p in parties] == ["signed", "current", "pending"]
    parties[1]["status"] = "signed"
    parties[2]["status"] = "signed"
    assert finish(parties, "sequential") == "completed"


def test_all_at_once_opens_every_waiting_person_and_a_decline_ends_it():
    parties = [_party(0, "pending"), _party(1, "pending")]
    open_turns(parties, "parallel")
    assert [p["status"] for p in parties] == ["current", "current"]
    parties[0]["status"] = "declined"
    assert finish(parties, "parallel") == "declined"


def test_a_party_needs_a_name_an_email_and_a_known_mark():
    assert clean_party({"name": " Ara ", "email": "Ara@Example.com", "mark": "stamp"}) == {
        "name": "Ara",
        "email": "ara@example.com",
        "mark": "stamp", "field_id": None}
    assert clean_party({"name": "", "email": "a@b.co", "mark": "sign"}) is None
    assert clean_party({"name": "Ara", "email": "not-an-email", "mark": "sign"}) is None
    assert mask_email("ara@example.com") == "a***@example.com"


def test_a_code_matches_only_before_it_expires():
    code, hashed, expires = new_code()
    assert code_matches(hashed, code, expires)
    assert not code_matches(hashed, "000000", expires)
    assert not code_matches(hashed, code, datetime.now(timezone.utc) - timedelta(minutes=1))


def test_the_guest_reads_the_words_and_the_consent_is_one_we_show():
    text = plain_text({"content": {"type": "doc", "content": [
        {"type": "paragraph", "content": [{"type": "text", "text": "Rent is due."}]},
    ]}})
    assert text == "Rent is due."
    assert accept_disclosure("something else") == ""
    messages = Path(__file__).resolve().parents[4] / "client" / "src" / "messages"
    for locale in ("en", "km", "vi"):
        disclosure = json.loads((messages / f"{locale}.json").read_text())["docs_sign"]["disclosure"]
        assert disclosure in DISCLOSURES
    for locale in ("de", "es", "fr", "id", "ja", "th", "zh"):
        disclosure = json.loads((messages / f"{locale}.json").read_text())["docs_sign"]["disclosure"]
        assert disclosure in DISCLOSURES

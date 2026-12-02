"""A document seal covers one exact version, and a copied picture is not enough to change it."""

import base64
import json
from pathlib import Path

import pytest

from src.modules.office_files.seals import (
    STATEMENTS,
    accept_statement,
    clean_mark,
    document_hash,
    frozen_change,
    payload_for,
    sign_payload,
    verified,
)


def _png(body: bytes = b"pixels") -> str:
    return "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + body).decode()


def test_the_hash_ignores_key_order_and_changes_when_the_words_change():
    a = document_hash("Plan", {"page": {"size": "a4"}, "content": {"type": "doc"}})
    b = document_hash("Plan", {"content": {"type": "doc"}, "page": {"size": "a4"}})
    assert a == b
    assert document_hash("Plan", {"content": {"type": "doc", "text": "signed"}}) != a


def test_the_seal_checks_the_record_and_rejects_a_different_one():
    payload = payload_for("file", 3, "abc", "sign", "user", next(iter(STATEMENTS)), "2026-11-22T00:00:00+00:00")
    seal = sign_payload(payload)
    assert verified(payload, seal)
    assert not verified(payload + " ", seal)


def test_a_mark_is_a_small_png_and_the_statement_is_one_the_person_was_shown():
    assert clean_mark(_png()).startswith("data:image/png;base64,")
    with pytest.raises(ValueError):
        clean_mark("data:image/png;base64," + base64.b64encode(b"not a png").decode())
    with pytest.raises(ValueError):
        accept_statement("I agree to something else")
    assert accept_statement("  " + next(iter(STATEMENTS)) + " ") in STATEMENTS
    messages = Path(__file__).resolve().parents[4] / "client" / "src" / "messages"
    for locale in ("en", "km", "vi"):
        agree = json.loads((messages / f"{locale}.json").read_text())["docs_sign"]["agree"]
        assert agree in STATEMENTS


def test_a_signed_document_refuses_a_different_save():
    file = type("F", (), {"frozen": True, "title": "Plan", "body": {"content": {}}})()
    assert not frozen_change(file, None, None)
    assert not frozen_change(file, "Plan", {"content": {}})
    assert frozen_change(file, "Changed", None)
    open_file = type("F", (), {"frozen": False, "title": "Plan", "body": {}})()
    assert not frozen_change(open_file, "Changed", {"x": 1})

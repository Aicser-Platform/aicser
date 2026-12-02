"""A seal on one exact version of a document.

The mark (a signature, a stamp, or a thumbprint) is what a person sees on the page. The proof is
that a signed-in person agreed to that version: a hash of the title and body, and an HMAC over
the record. ``DOCUMENT_SEAL_KEY`` is the HMAC key when it is set. Otherwise the key is derived
from ``JWT_SECRET_KEY`` and is not the sign-in key itself.

A thumbprint here is ink the person makes, the way they would press a page. It is not a
fingerprint that is read, stored, or matched.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from typing import Any, Dict, Optional

from src.core.config import settings

# The words the person confirms. The server accepts only these, so the stored sentence is one
# they were shown (English, Khmer, or Vietnamese).
STATEMENTS = frozenset({
    "I have read this document and agree to sign it electronically under the signing terms.",
    "ខ្ញុំបានអានឯកសារនេះ ហើយយល់ព្រមចុះហត្ថលេខាតាមអេឡិចត្រូនិកតាមលក្ខខណ្ឌចុះហត្ថលេខា។",
    "Tôi đã đọc tài liệu này và đồng ý ký điện tử theo điều khoản ký.",
    "I agree this version is complete, and I am applying my mark to it.",
    "ខ្ញុំយល់ព្រមថាកំណែនេះគ្រប់គ្រាន់ ហើយខ្ញុំកំពុងដាក់ស្លាកសញ្ញារបស់ខ្ញុំលើវា។",
    "Tôi đồng ý phiên bản này là đầy đủ, và tôi đang đóng dấu của mình lên nó.",
})

MARKS = frozenset({"sign", "stamp", "thumb"})
FROZEN_MESSAGE = "This document is signed. Start a new version to change it."
MAX_MARK_CHARS = 180_000
_PNG = b"\x89PNG\r\n\x1a\n"


def document_hash(title: str, body: Dict[str, Any]) -> str:
    """A hash of the title and the editor body. Key order does not change the hash."""
    payload = json.dumps(
        {"body": body or {}, "title": title or ""},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
        default=str,
    )
    return hashlib.sha256(payload.encode()).hexdigest()


def frozen_change(file: Any, title: Optional[str], body: Optional[Dict[str, Any]]) -> bool:
    """True when a sealed document would be saved as different words."""
    if not getattr(file, "frozen", False):
        return False
    next_title = file.title if title is None else (title.strip()[:200] or file.title)
    next_body = file.body if body is None else body
    return document_hash(next_title, next_body or {}) != document_hash(file.title or "", file.body or {})


def seal_key() -> bytes:
    dedicated = os.getenv("DOCUMENT_SEAL_KEY", "").strip()
    if dedicated:
        return dedicated.encode()
    return hmac.new(settings.JWT_SECRET_KEY.encode(), b"aicser-document-seal-v1", hashlib.sha256).digest()


def sign_payload(payload: str) -> str:
    return hmac.new(seal_key(), payload.encode(), hashlib.sha256).hexdigest()


def payload_for(file_id: str, version: int, content_hash: str, mark: str, signer_id: str, statement: str, stamp: str) -> str:
    return f"v1|{file_id}|{version}|{content_hash}|{mark}|{signer_id}|{statement}|{stamp}"


def with_field(payload: str, field_id: Optional[str]) -> str:
    """The place in the document is part of what is sealed."""
    return f"{payload}|field:{field_id}" if field_id else payload


def ceremony_payload(
    file_id: str, version: int, content_hash: str, mark: str, signer_id: str, email: str, auth: str, statement: str, stamp: str
) -> str:
    """A seal made inside a signing request also names how the person was identified."""
    return f"v2|{file_id}|{version}|{content_hash}|{mark}|{signer_id}|{email}|{auth}|{statement}|{stamp}"


def verified(payload: str, seal: str) -> bool:
    try:
        return hmac.compare_digest(sign_payload(payload), seal)
    except Exception:
        return False


def clean_mark(value: str) -> str:
    """A PNG data URL of the mark, small enough to keep beside the record."""
    if not isinstance(value, str) or not value.startswith("data:image/png;base64,"):
        raise ValueError("The mark has to be a PNG.")
    if len(value) > MAX_MARK_CHARS:
        raise ValueError("That mark is too large.")
    try:
        raw = base64.b64decode(value.split(",", 1)[1], validate=True)
    except Exception as exc:
        raise ValueError("The mark could not be read.") from exc
    if not raw.startswith(_PNG):
        raise ValueError("The mark has to be a PNG.")
    return value


def accept_statement(value: str) -> str:
    clean = (value or "").strip()
    if clean not in STATEMENTS:
        raise ValueError("Confirm the statement shown with the mark.")
    return clean

"""Value-level secret and PII redaction for free-text prose, tool arguments, and public snapshots.

Key-name redaction alone misses secrets or personal data embedded inside sentences (e.g. a pasted
API key, JWT, database URL, email address, phone number, SSN, or credit card number). This module
scrubs both dictionary keys and free-text values deterministically with zero external dependencies.
"""

from __future__ import annotations

import re
from typing import Any

_SECRET_KEY_RE = re.compile(
    r"(pass(word)?|secret|token|api[_-]?key|authorization|cookie|credential|dsn|private[_-]?key)",
    re.IGNORECASE,
)

# High-confidence secret patterns (always redacted in both audit logs and public snapshots).
_SECRET_PATTERNS = (
    (re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"), "[REDACTED_PRIVATE_KEY]"),
    (re.compile(r"\b(?:sk-(?:proj-|ant-api\d+-)?[A-Za-z0-9_-]{20,})\b"), "[REDACTED_API_KEY]"),
    (re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b"), "[REDACTED_AWS_KEY]"),
    (re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b"), "[REDACTED_GH_TOKEN]"),
    (re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}\b"), "[REDACTED_SLACK_TOKEN]"),
    (re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"), "[REDACTED_JWT]"),
    (re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/=-]{16,}\b"), "Bearer [REDACTED_TOKEN]"),
    (re.compile(r"\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp)://[^/\s:@]+:[^/\s@]+@"), "[REDACTED_DSN]@"),
)

# PII patterns (redacted in public snapshots; optional in internal workspace logs).
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_SSN_RE = re.compile(r"\b\d{3}-\d{2}-\d{4}\b")
_CARD_CANDIDATE_RE = re.compile(r"\b(?:\d[ -]*?){13,19}\b")
_PHONE_RE = re.compile(r"(?<!\w)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,4}[\s.-])\d{3,4}[\s.-]\d{4}(?!\w)")


def _luhn_valid(digits: str) -> bool:
    if not (13 <= len(digits) <= 19) or not digits.isdigit():
        return False
    total = 0
    for idx, ch in enumerate(reversed(digits)):
        n = int(ch)
        if idx % 2 == 1:
            n *= 2
            if n > 9:
                n -= 9
        total += n
    return total % 10 == 0


def _scrub_card(match: re.Match[str]) -> str:
    raw = match.group(0)
    digits = re.sub(r"\D", "", raw)
    return "[REDACTED_CARD]" if _luhn_valid(digits) else raw


def scrub_text(text: str, *, scrub_pii: bool = True) -> str:
    """Scrub literal secrets (and optionally PII) from free-text prose."""
    if not text:
        return text
    out = text
    for pattern, replacement in _SECRET_PATTERNS:
        out = pattern.sub(replacement, out)
    if scrub_pii:
        out = _EMAIL_RE.sub("[REDACTED_EMAIL]", out)
        out = _SSN_RE.sub("[REDACTED_SSN]", out)
        out = _CARD_CANDIDATE_RE.sub(_scrub_card, out)
        out = _PHONE_RE.sub("[REDACTED_PHONE]", out)
    return out


def scrub_value(value: Any, *, scrub_pii: bool = True, depth: int = 0, max_str: int = 8000) -> Any:
    """Recursively scrub secret keys and literal secret/PII values from JSON-like structures."""
    if depth > 6:
        return "…"
    if isinstance(value, dict):
        return {
            k: ("***" if _SECRET_KEY_RE.search(str(k)) else scrub_value(v, scrub_pii=scrub_pii, depth=depth + 1, max_str=max_str))
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [scrub_value(v, scrub_pii=scrub_pii, depth=depth + 1, max_str=max_str) for v in value[:200]]
    if isinstance(value, str):
        cleaned = scrub_text(value, scrub_pii=scrub_pii)
        return cleaned[:max_str] + "…" if len(cleaned) > max_str else cleaned
    return value

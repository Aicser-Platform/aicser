"""What an agent is about to write or send, checked for secrets and personal data.

Reading is never stopped. A change or message whose content looks like a credential (an API key, a
private key, a password), a payment card number, or personal data in bulk (many email addresses or
phone numbers) pauses for the person's approval with the reason, and the decision is audited like any
other approval. This follows the data-minimisation and security expectations of GDPR, PDPA, PCI DSS and
SOC 2: such content should not be copied into documents or sent on without someone deciding to.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Iterable, List

# Credentials, by their well-known shapes.
_SECRET_PATTERNS = (
    ("a private key", re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----")),
    ("an AWS access key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("a GitHub token", re.compile(r"\bgh[pousr]_[A-Za-z0-9]{36,}\b")),
    ("a Slack token", re.compile(r"\bxox[abprs]-[A-Za-z0-9-]{10,}\b")),
    ("an API key", re.compile(r"\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b|\bsk-[A-Za-z0-9_-]{20,}\b")),
    ("a Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("a sign-in token", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b")),
    ("a password", re.compile(r"(?i)\b(?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token)\s*[:=]\s*\S{6,}")),
    ("a connection string with a password", re.compile(r"(?i)\b[a-z][a-z0-9+.-]*://[^\s:/@]+:[^\s@]{3,}@")),
)
_CARD = re.compile(r"\b(?:\d[ -]?){13,19}\b")
_EMAIL = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_PHONE = re.compile(r"(?<!\w)\+?\d[\d ().-]{7,}\d(?!\w)")
BULK_PERSONAL = 20  # this many email addresses or phone numbers in one write counts as bulk personal data
_SKIP_KEYS = re.compile(r"^(src|image|logo|data_url|base64)$", re.I)  # pictures are base64, not secrets


@dataclass(frozen=True)
class Finding:
    kind: str  # "secret" | "card" | "personal"
    what: str  # plain words: "an AWS access key", "30 email addresses"


def _luhn(digits: str) -> bool:
    total, alt = 0, False
    for ch in reversed(digits):
        d = int(ch)
        if alt:
            d = d * 2 - 9 if d * 2 > 9 else d * 2
        total += d
        alt = not alt
    return total % 10 == 0


def _texts(value: Any, depth: int = 0) -> Iterable[str]:
    if depth > 8:
        return
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for k, v in value.items():
            if not _SKIP_KEYS.match(str(k)):
                yield from _texts(v, depth + 1)
    elif isinstance(value, (list, tuple)):
        for v in value[:2000]:
            yield from _texts(v, depth + 1)


def scan(value: Any) -> List[Finding]:
    """Secrets, card numbers and bulk personal data in ``value`` (tool arguments)."""
    text = "\n".join(t for t in _texts(value) if not t.startswith("data:image/"))[:2_000_000]
    if not text:
        return []
    found: List[Finding] = []
    for what, pattern in _SECRET_PATTERNS:
        if pattern.search(text):
            found.append(Finding("secret", what))
    cards = {re.sub(r"\D", "", m.group(0)) for m in _CARD.finditer(text)}
    if any(13 <= len(c) <= 19 and _luhn(c) and len(set(c)) > 1 for c in cards):
        found.append(Finding("card", "a payment card number"))
    emails = len(set(_EMAIL.findall(text)))
    phones = len({re.sub(r"\D", "", p) for p in _PHONE.findall(text) if 8 <= len(re.sub(r"\D", "", p)) <= 15})
    if emails >= BULK_PERSONAL:
        found.append(Finding("personal", f"{emails} email addresses"))
    if phones >= BULK_PERSONAL:
        found.append(Finding("personal", f"{phones} phone numbers"))
    return found


def mask_secrets(text: str) -> str:
    """The text with anything shaped like a credential replaced by "[hidden]"."""
    for _what, pattern in _SECRET_PATTERNS:
        text = pattern.sub("[hidden]", text)
    return text


def approval_reason(findings: List[Finding]) -> str:
    """One sentence for the approval card."""
    whats = ", ".join(dict.fromkeys(f.what for f in findings))
    return (f"This would write or send what looks like {whats}. Sensitive data is only copied or shared when "
            "you decide to; allow it only if that is intended.")

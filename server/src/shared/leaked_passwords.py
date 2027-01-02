"""Refusing passwords that are already known to attackers, at sign-up, reset and change.

Two checks, in this order:

* a short list of the passwords tried first in every credential attack, here in the code (works offline);
* the public Pwned Passwords range API, by k-anonymity: only the first 5 characters of the password's SHA-1 leave
  the server, the answer is every leaked hash with that start (padded with decoys), and the match is made here. The
  password, its full hash and the person's email are never sent.

``LEAKED_PASSWORD_CHECK=off`` turns the online check off (an installation with no internet); the list still applies.
When the service can't be reached in time, the password is allowed: a sign-up never waits on someone else's outage.
"""

from __future__ import annotations

import hashlib
import logging
import os

logger = logging.getLogger(__name__)

RANGE_URL = "https://api.pwnedpasswords.com/range/{prefix}"
TIMEOUT_S = 2.5
MESSAGE = "This password has appeared in a data leak, so it isn't safe to use. Please choose a different one."

# The most tried passwords of 8+ characters (the shortest allowed), lower case: refused with no network at all.
COMMON = frozenset("""
password password1 password12 password123 passw0rd p@ssw0rd p@ssword 12345678 123456789 1234567890 0123456789
87654321 11111111 00000000 12341234 11223344 123123123 12344321 qwertyui qwerty12 qwerty123 qwertyuiop 1q2w3e4r
1q2w3e4r5t 1qaz2wsx zaq12wsx qazwsxedc asdfghjk asdf1234 abcd1234 abc12345 aa123456 a1234567 iloveyou iloveyou1
sunshine princess football baseball superman trustno1 letmein1 welcome1 welcome123 admin123 administrator
changeme monkey123 dragon123 starwars whatever computer internet michael1 jennifer charlie1 master123 shadow12
""".split())


def _sha1(password: str) -> str:
    # The range API's own format, only its first 5 characters sent; never used to store or check a password here.
    return hashlib.sha1(password.encode("utf-8"), usedforsecurity=False).hexdigest().upper()  # noqa: S324


def common(password: str) -> bool:
    return (password or "").strip().lower() in COMMON


def found_in(range_body: str, suffix: str) -> bool:
    """Whether ``suffix`` is among the range answer's leaked hashes (decoy lines have a count of 0)."""
    for line in (range_body or "").splitlines():
        tail, _, count = line.strip().partition(":")
        if tail.upper() == suffix and count.strip() not in ("", "0"):
            return True
    return False


async def leaked(password: str) -> bool:
    """Whether the password is too well known to use."""
    if not password:
        return False
    if common(password):
        return True
    if os.getenv("LEAKED_PASSWORD_CHECK", "on").strip().lower() in ("off", "false", "0", "no"):
        return False
    digest = _sha1(password)
    try:
        import httpx

        async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
            res = await client.get(RANGE_URL.format(prefix=digest[:5]),
                                   headers={"Add-Padding": "true", "User-Agent": "aicser-server"})
        if res.status_code != 200:
            return False
        return found_in(res.text, digest[5:])
    except Exception:  # noqa: BLE001 - unreachable: allowed, see the module note
        logger.info("leaked-password check unavailable; password allowed")
        return False


async def refuse_if_leaked(password: str) -> None:
    """Raise ValueError(MESSAGE) for a leaked or common password."""
    if await leaked(password):
        raise ValueError(MESSAGE)

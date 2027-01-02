"""The human check (Cloudflare Turnstile) on sign-up, password reset and, after a few wrong passwords, sign-in.

On only when ``TURNSTILE_SECRET_KEY`` is set (the web shows the widget with ``NEXT_PUBLIC_TURNSTILE_SITE_KEY``). When
it's on and the check can't run, nobody gets through unchecked. The desktop app signs in through the web page, so it
meets the same check there.
"""

from __future__ import annotations

import logging
import os
from typing import Optional

from fastapi import HTTPException, status

logger = logging.getLogger(__name__)

VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
# Wrong passwords for an account (from this address) before sign-in asks for the check too.
LOGIN_FAILURES_BEFORE_CHECK = 3


def enabled() -> bool:
    return bool(os.getenv("TURNSTILE_SECRET_KEY", "").strip())


async def passed(token: Optional[str], ip: Optional[str]) -> bool:
    if not enabled():
        return True
    if not token:
        return False
    try:
        import httpx

        async with httpx.AsyncClient(timeout=5) as client:
            res = await client.post(VERIFY_URL, data={"secret": os.getenv("TURNSTILE_SECRET_KEY", "").strip(),
                                                      "response": token, **({"remoteip": ip} if ip else {})})
        return bool(res.json().get("success"))
    except Exception as exc:  # noqa: BLE001 - if the check can't run, nobody gets through unchecked
        logger.warning("human check unavailable: %s", type(exc).__name__)
        return False


def required() -> HTTPException:
    """The answer when the check is missing or failed: the page shows the widget (again) and retries."""
    return HTTPException(status_code=status.HTTP_400_BAD_REQUEST,
                         detail={"error": "captcha_required", "message": "Please confirm you're a person, then try again."})


async def require(token: Optional[str], ip: Optional[str]) -> None:
    if not await passed(token, ip):
        raise required()

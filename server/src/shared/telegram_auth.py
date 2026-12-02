"""Checking that Telegram vouched for a person: the Login Widget's fields or a Mini App's initData, each signed with
the bot's token (core.telegram.org/widgets/login, core.telegram.org/bots/webapps). No bot library needed."""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from typing import Any, Dict, Optional
from urllib.parse import parse_qsl

MAX_AGE_S = 24 * 3600


def _token() -> Optional[str]:
    from src.core.config import settings

    return getattr(settings, "TELEGRAM_BOT_TOKEN", None) or None


def _fresh(auth_date: Any, now: Optional[float] = None) -> bool:
    try:
        return 0 <= (now or time.time()) - int(auth_date) <= MAX_AGE_S
    except (TypeError, ValueError):
        return False


def verify_widget(data: Dict[str, Any], token: Optional[str] = None, now: Optional[float] = None) -> Optional[Dict[str, Any]]:
    """The Login Widget's fields when Telegram signed them (and recently); else None."""
    token = token or _token()
    if not token or not data.get("hash"):
        return None
    check = "\n".join(f"{k}={data[k]}" for k in sorted(data) if k != "hash" and data[k] is not None)
    digest = hmac.new(hashlib.sha256(token.encode()).digest(), check.encode(), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(digest, str(data["hash"])) or not _fresh(data.get("auth_date"), now):
        return None
    return {k: v for k, v in data.items() if k != "hash"}


def verify_init_data(init_data: str, token: Optional[str] = None, now: Optional[float] = None) -> Optional[Dict[str, Any]]:
    """A Mini App's user (id, first_name, username, language_code…) when Telegram signed its initData; else None."""
    token = token or _token()
    if not token or not init_data:
        return None
    fields = dict(parse_qsl(init_data, keep_blank_values=True))
    given = fields.pop("hash", "")
    # Every other field is signed, including "signature" (Telegram's key for third-party checks).
    check = "\n".join(f"{k}={fields[k]}" for k in sorted(fields))
    secret = hmac.new(b"WebAppData", token.encode(), hashlib.sha256).digest()
    digest = hmac.new(secret, check.encode(), hashlib.sha256).hexdigest()
    if not given or not hmac.compare_digest(digest, given) or not _fresh(fields.get("auth_date"), now):
        return None
    try:
        user = json.loads(fields.get("user") or "{}")
    except json.JSONDecodeError:
        return None
    return user if user.get("id") else None

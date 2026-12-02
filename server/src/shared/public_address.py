"""The address the internet reaches this Aicser at: what Slack, Teams, Google or Microsoft call back to.

PUBLIC_URL when set (only if it differs from the app's own), else FRONTEND_URL — on a real domain that one setting
is enough. ``reachable`` says whether an outside service can call it: https, and not this computer or a private
network (localhost during development is not).
"""

from __future__ import annotations

import os
from ipaddress import ip_address
from typing import Tuple
from urllib.parse import urlparse


def public_base() -> Tuple[str, bool]:
    from src.core.config import settings

    base = (os.getenv("PUBLIC_URL", "").strip() or str(getattr(settings, "FRONTEND_URL", "") or "")).rstrip("/")
    u = urlparse(base)
    host = (u.hostname or "").lower()
    try:
        private = ip_address(host).is_private or ip_address(host).is_loopback
    except ValueError:
        private = host == "localhost" or host.endswith((".local", ".internal", ".lan"))
    return base, bool(base) and u.scheme == "https" and not private


def public_url(path: str) -> Tuple[str, bool]:
    base, reachable = public_base()
    return f"{base}{path}", reachable

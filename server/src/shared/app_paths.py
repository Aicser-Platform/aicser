"""A page of the web app given by someone else (an invitation's "open this after joining", a link's way back): kept
only when it is a path inside the app, never an address on another site or a way around sign-in.

The web's own check (client ``lib/auth/returnTo.ts``) follows the same rules.
"""

from __future__ import annotations

import re
from typing import Optional
from urllib.parse import urlsplit

MAX_LENGTH = 512
_NOT_PAGES = ("/api/", "/login", "/logout", "/auth/", "/oauth/", "/invite/")
_UNSAFE = re.compile(r"[\x00-\x20\x7f\\]")


def app_path(value: Optional[str]) -> Optional[str]:
    """``value`` when it is a page of the app (``/apps?app=…``), else None."""
    if not isinstance(value, str):
        return None
    path = value.strip()
    if not path or len(path) > MAX_LENGTH or not path.startswith("/") or path.startswith("//"):
        return None
    if _UNSAFE.search(path):  # "/\evil.example" is another site to a browser; spaces and controls hide tricks
        return None
    parts = urlsplit(path)
    if parts.scheme or parts.netloc:
        return None
    lowered = parts.path.lower()
    if any(lowered == p.rstrip("/") or lowered.startswith(p) for p in _NOT_PAGES):
        return None
    return path

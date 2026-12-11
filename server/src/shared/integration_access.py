"""What each integration may do for an organization: read (Aicser takes in from it) and write (Aicser sends
to it). Stored in organizations.settings["integration_access"] as {key: {"read": bool, "write": bool}};
anything not set is allowed, so nothing changes until an admin turns something off.

What read and write mean, per integration, and where each is enforced:

* email      write: Aicser sends email (alerts, automations, briefs)               shared/deliver.py, alerts
* slack      read: people ask Aicser in Slack · write: Aicser posts to channels     slack/router.py · deliver, alerts
* teams      read: people ask Aicser in Teams · write: Aicser posts to channels     teams/handlers.py · deliver, alerts
* telegram   read: people ask Aicser in Telegram · write: Aicser messages people     telegram/handlers.py
* whatsapp   read: customers and members write in · write: Aicser messages them     messaging/
* messenger  read/write: the same on Facebook Messenger and Instagram                 messaging/
* microsoft  read: OneDrive/SharePoint files in, Outlook mail and calendar · write: files out to OneDrive
* google     read: Google Drive files in, Gmail and Google Calendar · write: files out to Google Drive
* dropbox    read: files in · write: files out                                       drives/service.py
* apps       read: Facebook, Instagram, ads, and later apps of the same kind       connectors/oauth (no posting, no spend changes)
"""

from __future__ import annotations

import json
import logging
import time
from typing import Any, Dict, Optional, Tuple

logger = logging.getLogger(__name__)

# key → which of read / write it has (a missing mode isn't offered: email only sends).
CATALOG: Dict[str, Tuple[str, ...]] = {
    "email": ("write",),
    "slack": ("read", "write"),
    "teams": ("read", "write"),
    "telegram": ("read", "write"),
    "whatsapp": ("read", "write"),
    "messenger": ("read", "write"),
    "microsoft": ("read", "write"),
    "google": ("read", "write"),
    "dropbox": ("read", "write"),
    # One switch for every app-type connection (Meta today). A new app joins this tile, it does not get its own.
    "apps": ("read",),
}
# Storage, mail, and app vendors → the integration that governs them.
PROVIDER_KEY = {"onedrive": "microsoft", "outlook": "microsoft", "google_drive": "google", "gmail": "google",
                "dropbox": "dropbox", "meta": "apps", "facebook": "apps", "instagram": "apps"}
CACHE_SECONDS = 60
_memo: Dict[str, Tuple[float, Dict[str, Dict[str, bool]]]] = {}


def clean(raw: Dict[str, Any]) -> Dict[str, Dict[str, bool]]:
    """Only known integrations and modes, as booleans; ``True`` everywhere is stored as nothing."""
    out: Dict[str, Dict[str, bool]] = {}
    for key, modes in CATALOG.items():
        given = raw.get(key) or {}
        off = {m: False for m in modes if given.get(m) is False}
        if off:
            out[key] = off
    return out


async def settings_of(organization_id: Optional[str]) -> Dict[str, Dict[str, bool]]:
    if not organization_id:
        return {}
    hit = _memo.get(str(organization_id))
    if hit and hit[0] > time.monotonic():
        return hit[1]
    value: Dict[str, Dict[str, bool]] = {}
    try:
        from sqlalchemy import text

        from src.db.session import async_session

        async with async_session() as db:
            raw = (await db.execute(text("SELECT settings FROM organizations WHERE CAST(id AS text) = :o"),
                                    {"o": str(organization_id)})).scalar()
        raw = json.loads(raw) if isinstance(raw, str) else (raw or {})
        value = clean(raw.get("integration_access") or {})
    except Exception:  # noqa: BLE001 - a failed lookup never blocks work (everything defaults to allowed)
        logger.debug("integration access lookup failed for %s", organization_id, exc_info=True)
    _memo[str(organization_id)] = (time.monotonic() + CACHE_SECONDS, value)
    return value


async def allowed(organization_id: Optional[str], key: str, mode: str) -> bool:
    """Whether the organization lets this integration read or write (allowed unless an admin turned it off)."""
    key = PROVIDER_KEY.get(key, key)
    if key not in CATALOG or mode not in CATALOG[key]:
        return True
    return (await settings_of(organization_id)).get(key, {}).get(mode, True) is not False


def forget(organization_id: Optional[str] = None) -> None:
    if organization_id:
        _memo.pop(str(organization_id), None)
    else:
        _memo.clear()


class IntegrationOff(Exception):
    """An admin turned this integration's read or write off for the organization."""

    def __init__(self, key: str, mode: str):
        self.key, self.mode = key, mode
        what = "reading from" if mode == "read" else "sending to"
        super().__init__(f"Your organization turned off {what} {key.title()} (Settings › Integrations).")


async def require(organization_id: Optional[str], key: str, mode: str) -> None:
    if not await allowed(organization_id, key, mode):
        raise IntegrationOff(PROVIDER_KEY.get(key, key), mode)

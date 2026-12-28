"""The organization's rules for its Drive, like Google Workspace's shared-drive settings and OneDrive's sync policies:

* ``sync``: the Drive on computers. on · managed (only computers registered as the organization's devices) · off.
* ``move_out``: who may move a file out of a project (to My files or another project): editors (anyone who may change
  both places) · admins (organization owners and admins) · off (copies only; the original stays in its project).
* ``backup``: whether people may back up folders of their computers into their My files: on · off.

Kept in ``organizations.settings.drive`` (the publishing policy's pattern), so every edition has them. An older rule in
the Agent's device rules (``device.drive_sync``) still counts until the organization saves these. Personal
organizations (Free and Pro) keep the defaults: there is nobody to govern but the owner."""

from __future__ import annotations

import json
import logging
from typing import Any, Dict, Optional

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

logger = logging.getLogger(__name__)

CHOICES: Dict[str, tuple] = {"sync": ("on", "managed", "off"), "move_out": ("editors", "admins", "off"),
                             "backup": ("on", "off")}
DEFAULTS: Dict[str, str] = {"sync": "on", "move_out": "editors", "backup": "on"}
ADMIN_ROLES = ("org_owner", "org_admin")


def clean(rules: Dict[str, Any]) -> Dict[str, str]:
    """Only known rules with allowed values; anything else falls back to the default."""
    return {k: (str(rules.get(k)) if str(rules.get(k)) in CHOICES[k] else DEFAULTS[k]) for k in DEFAULTS}


async def get_rules(db: AsyncSession, organization_id: Optional[Any]) -> Dict[str, str]:
    if not organization_id:
        return dict(DEFAULTS)
    saved: Dict[str, Any] = {}
    try:
        row = (await db.execute(text("SELECT settings FROM organizations WHERE id = CAST(:id AS uuid)"),
                                {"id": str(organization_id)})).first()
        settings = row[0] if row else None
        settings = json.loads(settings) if isinstance(settings, str) else (settings or {})
        saved = dict(settings.get("drive") or {}) if isinstance(settings, dict) else {}
    except Exception as exc:  # noqa: BLE001 - Community has no organizations table
        logger.debug("Drive rules unavailable: %s", exc)
        await db.rollback()
    if "sync" not in saved:
        try:
            from src.modules.agent.policy import get_policy

            legacy = ((await get_policy(str(organization_id))) or {}).get("device", {}).get("drive_sync")
            if legacy:
                saved["sync"] = legacy
        except Exception as exc:  # noqa: BLE001 - no Agent add-on
            logger.debug("Agent device rules unavailable: %s", exc)
    return clean(saved)


async def set_rules(db: AsyncSession, organization_id: Any, rules: Dict[str, Any]) -> Dict[str, str]:
    cleaned = clean({**(await get_rules(db, organization_id)), **rules})
    await db.execute(text(
        "UPDATE organizations SET settings = jsonb_set(COALESCE(settings, '{}'::jsonb), '{drive}', CAST(:r AS jsonb)) "
        "WHERE id = CAST(:id AS uuid)"), {"r": json.dumps(cleaned), "id": str(organization_id)})
    return cleaned


async def is_admin(db: AsyncSession, user_id: Any, organization_id: Any) -> bool:
    """An owner or admin of the organization."""
    if not organization_id:
        return False
    try:
        return bool((await db.execute(text(
            "SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = CAST(:u AS uuid) "
            "AND ur.organization_id = CAST(:o AS uuid) AND r.name = ANY(:names) AND ur.is_active AND NOT ur.is_deleted "
            "LIMIT 1"), {"u": str(user_id), "o": str(organization_id), "names": list(ADMIN_ROLES)})).first())
    except Exception as exc:  # noqa: BLE001 - Community has no roles
        logger.debug("Roles unavailable: %s", exc)
        await db.rollback()
        return False

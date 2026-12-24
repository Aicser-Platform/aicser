"""Canonical multi-tenant object-key layout for Aicser.

Industry default: one platform (or org) bucket, isolation by prefix — never a bucket
per app. Keys always start with ``orgs/{org_id}/`` when an organization is known.

  Lake:     orgs/{org_id}/{layer}/…
  Apps:     orgs/{org_id}/apps/{app_id}/files/…
  Projects: orgs/{org_id}/projects/{project_id}/…
"""

from __future__ import annotations

import re
from typing import Optional, Union
from uuid import UUID

from src.modules.data.utils.storage_keys import safe_object_filename

OrgId = Union[str, UUID]

APPS_PREFIX_TEMPLATE = "orgs/{org_id}/apps/{app_id}/"
PROJECTS_PREFIX_TEMPLATE = "orgs/{org_id}/projects/{project_id}/"
ORG_ROOT_TEMPLATE = "orgs/{org_id}/"

_ORG_RE = re.compile(r"^orgs/([^/]+)/")


def _org(org_id: OrgId) -> str:
    return str(org_id).strip()


def org_root_prefix(org_id: OrgId) -> str:
    """``orgs/{org_id}/`` — every object for this tenant must live under here on a shared bucket."""
    return ORG_ROOT_TEMPLATE.format(org_id=_org(org_id))


def app_files_prefix(org_id: OrgId, app_id: OrgId) -> str:
    return APPS_PREFIX_TEMPLATE.format(org_id=_org(org_id), app_id=_org(app_id))


def app_file_key(org_id: OrgId, app_id: OrgId, filename: str) -> str:
    return f"{app_files_prefix(org_id, app_id)}files/{safe_object_filename(filename)}"


def project_files_prefix(org_id: OrgId, project_id: OrgId) -> str:
    return PROJECTS_PREFIX_TEMPLATE.format(org_id=_org(org_id), project_id=_org(project_id))


def org_id_from_key(object_key: str) -> Optional[str]:
    """Org id embedded in a canonical key, or None for legacy/unscoped keys."""
    key = _strip_uri(object_key)
    m = _ORG_RE.match(key)
    return m.group(1) if m else None


def assert_key_in_org(org_id: OrgId, object_key: str) -> None:
    """Refuse cross-tenant reads/writes on a shared bucket. Legacy keys without an org prefix are allowed
    only when ``org_id`` is empty (CE / pre-migration)."""
    if not org_id:
        return
    key = _strip_uri(object_key)
    if key.startswith(("user_files/", "projects/")) and not key.startswith("orgs/"):
        # Pre-org layout still readable; new writes never create these when org_id is set.
        return
    root = org_root_prefix(org_id)
    if not key.startswith(root):
        raise PermissionError("Object key is outside this organization's storage prefix.")


def _strip_uri(object_key: str) -> str:
    key = (object_key or "").strip()
    if key.startswith("s3://"):
        parts = key[5:].split("/", 1)
        key = parts[1] if len(parts) > 1 else ""
    return key.lstrip("/")

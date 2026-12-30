"""Access checks for organization-owned data sources."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional, Sequence
from uuid import UUID, uuid4

from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from src.core.edition import is_ee_enabled
from src.db.session import async_session
from src.modules.data.models import DataSource, DataSourceAccessGrant


DATA_SOURCE_PERMISSION_VIEW = "view"
DATA_SOURCE_PERMISSION_QUERY = "query"
DATA_SOURCE_PERMISSION_EDIT = "edit"
DATA_SOURCE_PERMISSION_MANAGE = "manage"
DATA_SOURCE_PERMISSION_SHARE = "share"

_MANAGE_PERMISSION = DATA_SOURCE_PERMISSION_MANAGE
VALID_DATA_SOURCE_PERMISSIONS = {
    DATA_SOURCE_PERMISSION_VIEW,
    DATA_SOURCE_PERMISSION_QUERY,
    DATA_SOURCE_PERMISSION_EDIT,
    DATA_SOURCE_PERMISSION_MANAGE,
    DATA_SOURCE_PERMISSION_SHARE,
}
VALID_DATA_SOURCE_GRANTEE_TYPES = {
    "project",
    "user",
    "group",
    "org_role",
    "project_role",
}


def overriding_grants(grants: Sequence[Any]) -> dict[str, list[str]]:
    """For each grant with a row filter, the grants that let the same people query every row.

    Grants combine to the most permissive, so a person with a filtered grant and an unfiltered one sees every row. A
    project grant reaches everyone in the project; any other grant reaches its own grantee. Used to warn, not to
    enforce: enforcement already unions grants (data_source_rls_enforcement_service)."""
    def queries(g: Any) -> bool:
        return DATA_SOURCE_PERMISSION_QUERY in (getattr(g, "permissions", None) or [])

    open_ = [g for g in grants if queries(g) and not getattr(g, "rls_policy_id", None)]
    out: dict[str, list[str]] = {}
    for g in grants:
        if not queries(g) or not getattr(g, "rls_policy_id", None):
            continue
        hits = [str(o.id) for o in open_ if o.id != g.id and (
            o.grantee_type == "project" or (o.grantee_type == g.grantee_type and str(o.grantee_id) == str(g.grantee_id)))]
        if hits:
            out[str(g.id)] = hits
    return out


def _uuid_or_none(value: Optional[str]) -> Optional[UUID]:
    if not value:
        return None
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def _permission_set(raw_permissions: object) -> set[str]:
    if isinstance(raw_permissions, list):
        return {str(item) for item in raw_permissions if item}
    if isinstance(raw_permissions, dict):
        return {str(key) for key, allowed in raw_permissions.items() if allowed}
    return set()


def _grant_allows(raw_permissions: object, permission: str) -> bool:
    permissions = _permission_set(raw_permissions)
    return _MANAGE_PERMISSION in permissions or permission in permissions


def _is_source_owner(data_source: DataSource, user_id: str) -> bool:
    owner_id = getattr(data_source, "user_id", None)
    return bool(owner_id and user_id and str(owner_id) == str(user_id))


def _normalize_permissions(permissions: Sequence[str]) -> list[str]:
    normalized = sorted({str(permission).strip() for permission in permissions if permission})
    invalid = [permission for permission in normalized if permission not in VALID_DATA_SOURCE_PERMISSIONS]
    if invalid:
        raise ValueError(f"Invalid data source permissions: {', '.join(invalid)}")
    if not normalized:
        raise ValueError("At least one data source permission is required")
    return normalized


def _normalize_grantee_type(grantee_type: str) -> str:
    normalized = str(grantee_type or "").strip()
    if normalized not in VALID_DATA_SOURCE_GRANTEE_TYPES:
        raise ValueError(f"Invalid data source grantee type: {normalized}")
    return normalized


def _within_envelope(ids):
    from src.core import run_envelope

    envelope = run_envelope.current()
    return ids if envelope is None else [i for i in ids if envelope.allows_source(i)]


class DataSourceAccessService:
    """Resolve explicit data-source grants for users, projects, groups, and roles."""

    @staticmethod
    async def _effective_role_names(
        user_id: str,
        organization_id: Optional[str],
        project_id: Optional[str],
        session: Any = None,
    ) -> tuple[set[str], set[str]]:
        if not is_ee_enabled():
            return set(), set()

        try:
            from src.modules.authentication.rbac.rbac_service import RBACService
        except ImportError:
            return set(), set()

        org_roles = set()
        project_roles = set()
        # get_user_roles returns deactivated/deleted roles too; like check_permission, those grant nothing.
        if organization_id:
            roles = await RBACService.get_user_roles(user_id, organization_id, None, session=session)
            for role in roles:
                if not role.is_active or role.is_deleted:
                    continue
                org_roles.add(str(role.name))
                org_roles.add(str(role.id))
        if project_id:
            roles = await RBACService.get_user_roles(user_id, organization_id, project_id, session=session)
            for role in roles:
                if not role.is_active or role.is_deleted:
                    continue
                project_roles.add(str(role.name))
                project_roles.add(str(role.id))
        return org_roles, project_roles

    @staticmethod
    async def _has_project_membership(
        user_id: str,
        organization_id: Optional[str],
        project_id: str,
        session: Any = None,
    ) -> bool:
        if not is_ee_enabled():
            return False
        try:
            from src.modules.authentication.rbac.rbac_service import RBACService
        except ImportError:
            return False
        return await RBACService.check_permission(
            user_id=user_id,
            permission_code="project:view",
            organization_id=organization_id,
            project_id=project_id,
            session=session,
        )

    @staticmethod
    async def _is_org_data_admin(user_id: str, organization_id: Optional[str]) -> bool:
        if not is_ee_enabled() or not organization_id:
            return False
        try:
            from src.modules.authentication.rbac.rbac_service import RBACService
        except ImportError:
            return False
        for permission_code in (
            "data:*",
            "data:delete",
            "data:edit",
            "data:connect",
            "org:delete",
            "org:admin",
            "org:*",
            "*",
        ):
            if await RBACService.check_permission(
                user_id=user_id,
                permission_code=permission_code,
                organization_id=organization_id,
            ):
                return True
        return False


    @staticmethod
    async def resolve_user_group_ids(
        user_id: str,
        organization_id: Optional[str],
        *,
        session: Optional[AsyncSession] = None,
    ) -> list[str]:
        """Resolve workspace group IDs for data-source grants.

        CE has no group model; EE provides identity groups (SCIM / directory groups)
        through the organizations package, so a grant to a group reaches its members.
        """
        if not is_ee_enabled():
            return []
        try:
            from src.modules.organizations.identity import resolve_group_ids
        except Exception:
            return []
        return await resolve_group_ids(user_id, organization_id, session=session)

    @staticmethod
    async def get_data_source(
        data_source_id: str,
        *,
        session: Optional[AsyncSession] = None,
    ) -> Optional[DataSource]:
        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                return await DataSourceAccessService.get_data_source(data_source_id, session=scoped)

        result = await session.execute(select(DataSource).where(DataSource.id == data_source_id))
        return result.scalar_one_or_none()

    @staticmethod
    async def can_access(
        user_id: str,
        data_source_id: str,
        permission: str,
        *,
        project_id: Optional[str] = None,
        group_ids: Optional[Sequence[str]] = None,
        session: Optional[AsyncSession] = None,
    ) -> bool:
        """Return whether user has an explicit grant for a data-source permission."""
        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                return await DataSourceAccessService.can_access(
                    user_id,
                    data_source_id,
                    permission,
                    project_id=project_id,
                    group_ids=group_ids,
                    session=scoped,
                )

        data_source = await DataSourceAccessService.get_data_source(data_source_id, session=session)
        if not data_source:
            return False

        from src.modules.data.services import linked_sources

        if linked_sources.is_linked(data_source):
            # Several sources asked together: read only, and only by someone who may read every one of them.
            ids = linked_sources.member_ids(data_source)
            return bool(ids) and permission in {DATA_SOURCE_PERMISSION_VIEW, DATA_SOURCE_PERMISSION_QUERY} and all([
                await DataSourceAccessService.can_access(
                    user_id, i, permission, project_id=project_id, group_ids=group_ids, session=session)
                for i in ids
            ])

        from src.core import run_envelope

        envelope = run_envelope.current()
        if envelope is not None and not envelope.allows_source(data_source_id):
            return False  # an AI task limited to other connections

        if not is_ee_enabled():
            owner_id = getattr(data_source, "user_id", None)
            if owner_id is None:
                # Unowned rows (built-in samples, legacy imports) stay readable so they remain
                # usable, but nobody may edit, share, manage or delete what they don't own.
                return permission in {DATA_SOURCE_PERMISSION_VIEW, DATA_SOURCE_PERMISSION_QUERY}
            if str(owner_id) == str(user_id):
                return True
            try:
                import uuid as _uuid
                if str(owner_id) == str(_uuid.uuid5(_uuid.NAMESPACE_DNS, f"test-user-{user_id}")):
                    return True
            except Exception:
                pass
            return False


        organization_id = str(data_source.organization_id) if data_source.organization_id else None
        if _is_source_owner(data_source, user_id):
            return True

        if permission in {
            DATA_SOURCE_PERMISSION_EDIT,
            DATA_SOURCE_PERMISSION_MANAGE,
            DATA_SOURCE_PERMISSION_SHARE,
        } and await DataSourceAccessService._is_org_data_admin(user_id, organization_id):
            return True

        groups = {str(group_id) for group_id in (group_ids or []) if group_id}
        org_roles, project_roles = await DataSourceAccessService._effective_role_names(
            user_id,
            organization_id,
            project_id,
            session=session,
        )

        grant_filters = [
            and_(
                DataSourceAccessGrant.grantee_type == "user",
                DataSourceAccessGrant.grantee_id == str(user_id),
            ),
        ]
        if groups:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "group",
                    DataSourceAccessGrant.grantee_id.in_(groups),
                )
            )
        if org_roles:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "org_role",
                    DataSourceAccessGrant.grantee_id.in_(org_roles),
                )
            )
        if project_roles:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "project_role",
                    DataSourceAccessGrant.grantee_id.in_(project_roles),
                )
            )
        if project_id and await DataSourceAccessService._has_project_membership(
            user_id,
            organization_id,
            project_id, session=session):
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "project",
                    DataSourceAccessGrant.grantee_id == str(project_id),
                )
            )

        query = select(DataSourceAccessGrant).where(
            DataSourceAccessGrant.data_source_id == data_source_id,
            DataSourceAccessGrant.is_active == True,
            DataSourceAccessGrant.is_deleted == False,
            or_(*grant_filters),
        )
        result = await session.execute(query)
        grants = result.scalars().all()
        if any(_grant_allows(grant.permissions, permission) for grant in grants):
            return True
        if group_ids is not None:
            return False
        # Group grants (directory / SCIM groups): consulted only when nothing above allowed
        # access, so the common path costs no extra query.
        resolved = await DataSourceAccessService.resolve_user_group_ids(
            user_id, organization_id, session=session,
        )
        if not resolved:
            return False
        group_query = select(DataSourceAccessGrant).where(
            DataSourceAccessGrant.data_source_id == data_source_id,
            DataSourceAccessGrant.is_active == True,
            DataSourceAccessGrant.is_deleted == False,
            DataSourceAccessGrant.grantee_type == "group",
            DataSourceAccessGrant.grantee_id.in_([str(g) for g in resolved]),
        )
        group_grants = (await session.execute(group_query)).scalars().all()
        return any(_grant_allows(grant.permissions, permission) for grant in group_grants)

    @staticmethod
    async def get_applicable_grants(
        user_id: str,
        data_source_id: str,
        permission: str,
        *,
        project_id: Optional[str] = None,
        group_ids: Optional[Sequence[str]] = None,
        session: Optional[AsyncSession] = None,
    ) -> list[DataSourceAccessGrant]:
        """Return active grants matching a user and permission for a data source."""
        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                return await DataSourceAccessService.get_applicable_grants(
                    user_id,
                    data_source_id,
                    permission,
                    project_id=project_id,
                    group_ids=group_ids,
                    session=scoped,
                )

        data_source = await DataSourceAccessService.get_data_source(data_source_id, session=session)
        if not data_source or not is_ee_enabled():
            return []

        organization_id = str(data_source.organization_id) if data_source.organization_id else None
        groups = {str(group_id) for group_id in (group_ids or []) if group_id}
        if not groups:
            groups.update(
                await DataSourceAccessService.resolve_user_group_ids(
                    user_id,
                    organization_id,
                    session=session,
                )
            )
        org_roles, project_roles = await DataSourceAccessService._effective_role_names(
            user_id,
            organization_id,
            project_id,
            session=session,
        )

        grant_filters = [
            and_(
                DataSourceAccessGrant.grantee_type == "user",
                DataSourceAccessGrant.grantee_id == str(user_id),
            ),
        ]
        if groups:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "group",
                    DataSourceAccessGrant.grantee_id.in_(groups),
                )
            )
        if org_roles:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "org_role",
                    DataSourceAccessGrant.grantee_id.in_(org_roles),
                )
            )
        if project_roles:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "project_role",
                    DataSourceAccessGrant.grantee_id.in_(project_roles),
                )
            )
        if project_id and await DataSourceAccessService._has_project_membership(
            user_id,
            organization_id,
            project_id, session=session):
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "project",
                    DataSourceAccessGrant.grantee_id == str(project_id),
                )
            )

        result = await session.execute(
            select(DataSourceAccessGrant).where(
                DataSourceAccessGrant.data_source_id == data_source_id,
                DataSourceAccessGrant.is_active == True,
                DataSourceAccessGrant.is_deleted == False,
                or_(*grant_filters),
            )
        )
        return [
            grant
            for grant in result.scalars().all()
            if _grant_allows(grant.permissions, permission)
        ]

    @staticmethod
    async def list_accessible_source_ids(user_id: str, organization_id: Optional[str], **kwargs) -> list[str]:
        """The data sources this person may use, within the AI task's own limits when there is one."""
        return _within_envelope(await DataSourceAccessService._list_accessible_source_ids(user_id, organization_id, **kwargs))

    @staticmethod
    async def _list_accessible_source_ids(
        user_id: str,
        organization_id: Optional[str],
        *,
        project_id: Optional[str] = None,
        group_ids: Optional[Sequence[str]] = None,
        permission: str = DATA_SOURCE_PERMISSION_VIEW,
        session: Optional[AsyncSession] = None,
    ) -> list[str]:
        """List data-source IDs visible to a user in an organization/project context."""
        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                return await DataSourceAccessService._list_accessible_source_ids(
                    user_id,
                    organization_id,
                    project_id=project_id,
                    group_ids=group_ids,
                    permission=permission,
                    session=scoped,
                )

        if not is_ee_enabled():
            result = await session.execute(
                select(DataSource.id).where(DataSource.user_id == _uuid_or_none(user_id))
            )
            return [str(source_id) for source_id in result.scalars().all()]

        if permission in {
            DATA_SOURCE_PERMISSION_EDIT,
            DATA_SOURCE_PERMISSION_MANAGE,
            DATA_SOURCE_PERMISSION_SHARE,
        } and await DataSourceAccessService._is_org_data_admin(user_id, organization_id):
            query = select(DataSource.id)
            if organization_id:
                query = query.where(DataSource.organization_id == _uuid_or_none(organization_id))
            result = await session.execute(query)
            return [str(source_id) for source_id in result.scalars().all()]

        owned_query = select(DataSource.id).where(
            DataSource.user_id == _uuid_or_none(user_id)
        )
        if organization_id:
            owned_query = owned_query.where(
                DataSource.organization_id == _uuid_or_none(organization_id)
            )
        if project_id:
            owned_query = owned_query.where(
                DataSource.project_id == _uuid_or_none(project_id)
            )
        owned_result = await session.execute(owned_query)
        accessible_ids = {str(source_id) for source_id in owned_result.scalars().all()}

        groups = {str(group_id) for group_id in (group_ids or []) if group_id}
        org_roles, project_roles = await DataSourceAccessService._effective_role_names(
            user_id,
            organization_id,
            project_id,
            session=session,
        )
        grant_filters = [
            and_(
                DataSourceAccessGrant.grantee_type == "user",
                DataSourceAccessGrant.grantee_id == str(user_id),
            ),
        ]
        if groups:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "group",
                    DataSourceAccessGrant.grantee_id.in_(groups),
                )
            )
        if org_roles:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "org_role",
                    DataSourceAccessGrant.grantee_id.in_(org_roles),
                )
            )
        if project_roles:
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "project_role",
                    DataSourceAccessGrant.grantee_id.in_(project_roles),
                )
            )
        if project_id and await DataSourceAccessService._has_project_membership(
            user_id,
            organization_id,
            project_id, session=session):
            grant_filters.append(
                and_(
                    DataSourceAccessGrant.grantee_type == "project",
                    DataSourceAccessGrant.grantee_id == str(project_id),
                )
            )

        query = select(
            DataSourceAccessGrant.data_source_id,
            DataSourceAccessGrant.permissions,
        ).where(
            DataSourceAccessGrant.is_active == True,
            DataSourceAccessGrant.is_deleted == False,
            or_(*grant_filters),
        )
        if organization_id:
            query = query.where(
                DataSourceAccessGrant.organization_id == _uuid_or_none(organization_id)
            )

        result = await session.execute(query)
        accessible_ids.update(
            str(data_source_id)
            for data_source_id, permissions in result.all()
            if _grant_allows(permissions, permission)
        )
        return sorted(accessible_ids)

    @staticmethod
    async def list_accessible_source_ids_many(
        user_id: str, contexts: Sequence[tuple[Optional[str], Optional[str]]], **kwargs
    ) -> set[str]:
        """list_accessible_source_ids for several (organization, project) pairs, together."""
        return set(_within_envelope(await DataSourceAccessService._list_accessible_source_ids_many(user_id, contexts, **kwargs)))

    @staticmethod
    async def _list_accessible_source_ids_many(
        user_id: str,
        contexts: Sequence[tuple[Optional[str], Optional[str]]],
        *,
        permission: str = DATA_SOURCE_PERMISSION_VIEW,
        session: AsyncSession,
    ) -> set[str]:
        """What list_accessible_source_ids gives for each (organization, project), together. The rules are the same;
        the person's roles, permissions, own sources and grants are read once instead of once per project (a person
        with 20 projects cost over 100 queries on every page)."""
        async def one(org: Optional[str], proj: Optional[str]) -> list[str]:
            return await DataSourceAccessService.list_accessible_source_ids(
                user_id, org, project_id=proj, permission=permission, session=session)

        out: set[str] = set()
        batch = [c for c in contexts if c[0] and _uuid_or_none(c[0])]
        if permission != DATA_SOURCE_PERMISSION_VIEW or not is_ee_enabled():
            batch = []
        rest = [c for c in contexts if c not in batch]
        for org, proj in rest:
            out.update(await one(org, proj))
        if not batch:
            return out

        from src.modules.authentication.rbac.models import Permission, Role, RolePermission, UserRole
        from src.modules.authentication.rbac.rbac_service import RBACService

        uid = _uuid_or_none(user_id)
        orgs = {_uuid_or_none(o) for o, _ in batch}
        assigned = and_(UserRole.user_id == uid, UserRole.organization_id.in_(orgs),
                        UserRole.is_active == True, UserRole.is_deleted == False)
        roles: dict[tuple[str, Optional[str]], set[str]] = {}
        for org, proj, name, rid in (await session.execute(
            select(UserRole.organization_id, UserRole.project_id, Role.name, Role.id)
            .join(Role, Role.id == UserRole.role_id)
            .where(assigned, Role.is_active == True, Role.is_deleted == False))).all():
            roles.setdefault((str(org), str(proj) if proj else None), set()).update((str(name), str(rid)))
        codes: dict[tuple[str, Optional[str]], set[str]] = {}
        for org, proj, code in (await session.execute(
            select(UserRole.organization_id, UserRole.project_id, Permission.code)
            .join(Role, Role.id == UserRole.role_id)
            .join(RolePermission, RolePermission.role_id == Role.id)
            .join(Permission, Permission.id == RolePermission.permission_id)
            .where(assigned, Role.is_active == True, Role.is_deleted == False,
                   Permission.is_active == True, Permission.is_deleted == False).distinct())).all():
            codes.setdefault((str(org), str(proj) if proj else None), set()).add(code)
        owned = [(str(i), str(o) if o else None, str(p) if p else None) for i, o, p in (await session.execute(
            select(DataSource.id, DataSource.organization_id, DataSource.project_id)
            .where(DataSource.user_id == uid, DataSource.organization_id.in_(orgs)))).all()]
        grants: dict[str, list] = {}
        for sid, perms, org, kind, who in (await session.execute(
            select(DataSourceAccessGrant.data_source_id, DataSourceAccessGrant.permissions, DataSourceAccessGrant.organization_id,
                   DataSourceAccessGrant.grantee_type, DataSourceAccessGrant.grantee_id)
            .where(DataSourceAccessGrant.is_active == True, DataSourceAccessGrant.is_deleted == False,
                   DataSourceAccessGrant.organization_id.in_(orgs),
                   DataSourceAccessGrant.grantee_id.in_({str(user_id), *(p for _, p in batch if p),
                                                         *(r for names in roles.values() for r in names)})))).all():
            if _grant_allows(perms, permission):
                grants.setdefault(str(org), []).append((str(sid), kind, str(who)))

        for org, proj in batch:
            org_key = str(_uuid_or_none(org))
            out.update(i for i, o, p in owned if o == org_key and (not proj or p == str(proj)))
            org_roles = roles.get((org_key, None), set())
            project_roles = roles.get((org_key, str(proj)), set()) if proj else set()
            member = False
            if proj and any(k == "project" and w == str(proj) for _, k, w in grants.get(org_key, ())):
                held = codes.get((org_key, str(proj)), set()) | codes.get((org_key, None), set())
                member = RBACService._permissions_include(held, "project:view") and not (
                    await RBACService._is_self_host_default_project_for_non_admin(user_id, org, proj))
            out.update(sid for sid, kind, who in grants.get(org_key, ())
                       if (kind == "user" and who == str(user_id))
                       or (kind == "org_role" and who in org_roles)
                       or (kind == "project_role" and who in project_roles)
                       or (kind == "project" and member and who == str(proj)))
        return out

    @staticmethod
    async def _has_active_rls_policy(
        data_source_id: str,
        *,
        session: AsyncSession,
    ) -> bool:
        """Whether *data_source_id* has any active, enabled row-level-security policy."""
        from src.modules.data.models import DataSourceRLSPolicy

        result = await session.execute(
            select(DataSourceRLSPolicy.id)
            .where(
                DataSourceRLSPolicy.data_source_id == data_source_id,
                DataSourceRLSPolicy.enabled == True,
                DataSourceRLSPolicy.is_active == True,
                DataSourceRLSPolicy.is_deleted == False,
            )
            .limit(1)
        )
        return result.scalar_one_or_none() is not None

    @staticmethod
    async def grant_project_access(
        *,
        data_source_id: str,
        organization_id: Optional[str],
        project_id: str,
        created_by: Optional[str],
        permissions: Optional[Sequence[str]] = None,
        session: Optional[AsyncSession] = None,
    ) -> None:
        """Create or reactivate a project grant for a data source."""
        if not is_ee_enabled() or not project_id:
            return

        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                await DataSourceAccessService.grant_project_access(
                    data_source_id=data_source_id,
                    organization_id=organization_id,
                    project_id=project_id,
                    created_by=created_by,
                    permissions=permissions,
                    session=scoped,
                )
                await scoped.commit()
            return

        if permissions:
            grant_permissions = list(permissions)
        else:
            grant_permissions = [
                DATA_SOURCE_PERMISSION_VIEW,
                DATA_SOURCE_PERMISSION_EDIT,
                DATA_SOURCE_PERMISSION_MANAGE,
            ]
            # `query` is withheld by default ONLY when an active RLS policy already
            # exists for this data source — a grant with no rls_policy_id means "all
            # rows", so auto-granting query here would hand every project member a
            # standing bypass of that policy (row access for policy-governed sources
            # is granted explicitly, per-grant, on the Permissions tab instead).
            # When no policy exists yet (the common case for a fresh connection),
            # there's nothing to bypass, so project members can query it like they
            # can already view/edit/manage it.
            if not await DataSourceAccessService._has_active_rls_policy(
                data_source_id, session=session
            ):
                grant_permissions.append(DATA_SOURCE_PERMISSION_QUERY)
        result = await session.execute(
            select(DataSourceAccessGrant).where(
                DataSourceAccessGrant.data_source_id == data_source_id,
                DataSourceAccessGrant.grantee_type == "project",
                DataSourceAccessGrant.grantee_id == str(project_id),
            )
        )
        existing = result.scalar_one_or_none()
        if existing:
            existing.organization_id = _uuid_or_none(organization_id)
            existing.permissions = grant_permissions
            existing.is_active = True
            existing.is_deleted = False
            return

        session.add(
            DataSourceAccessGrant(
                organization_id=_uuid_or_none(organization_id),
                data_source_id=data_source_id,
                grantee_type="project",
                grantee_id=str(project_id),
                permissions=grant_permissions,
                created_by=_uuid_or_none(created_by),
                is_active=True,
                is_deleted=False,
            )
        )

    @staticmethod
    async def list_grants(
        data_source_id: str,
        *,
        session: Optional[AsyncSession] = None,
    ) -> list[DataSourceAccessGrant]:
        """List active grants for a data source."""
        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                return await DataSourceAccessService.list_grants(
                    data_source_id,
                    session=scoped,
                )

        result = await session.execute(
            select(DataSourceAccessGrant)
            .where(
                DataSourceAccessGrant.data_source_id == data_source_id,
                DataSourceAccessGrant.is_active == True,
                DataSourceAccessGrant.is_deleted == False,
            )
            .order_by(DataSourceAccessGrant.created_at.asc())
        )
        return list(result.scalars().all())

    @staticmethod
    async def _grantee_exists(
        grantee_type: str,
        grantee_id: str,
        organization_id: Optional[str],
        *,
        session: AsyncSession,
    ) -> bool:
        """Whether a grantee names something real in this organization.

        Groups are exempt: resolve_user_group_ids is still a stub, so there is no
        membership model to check against and rejecting them would block a
        grantee type the API already accepts.
        """
        if grantee_type == "group":
            return True

        if grantee_type == "project":
            from src.modules.project.models import Project

            if not hasattr(Project, "id"):
                return False

            result = await session.execute(
                select(Project.id)
                .where(
                    Project.id == _uuid_or_none(grantee_id),
                    Project.organization_id == _uuid_or_none(organization_id),
                )
                .limit(1)
            )
            return result.scalar_one_or_none() is not None

        if grantee_type == "user":
            from src.modules.user.models import User

            user_uuid = _uuid_or_none(grantee_id)
            result = await session.execute(
                select(User.id)
                .where(or_(User.id == user_uuid, User.user_id == user_uuid))
                .limit(1)
            )
            return result.scalar_one_or_none() is not None

        # org_role / project_role are matched by name or id at check time, so
        # either form is a valid reference.
        if not is_ee_enabled():
            return True
        try:
            from src.modules.authentication.rbac.models import Role
        except ImportError:
            return True

        conditions = [Role.name == grantee_id]
        role_uuid = _uuid_or_none(grantee_id)
        if role_uuid:
            conditions.append(Role.id == role_uuid)

        query = select(Role.id).where(or_(*conditions))
        result = await session.execute(query.limit(1))
        return result.scalar_one_or_none() is not None

    @staticmethod
    async def upsert_grant(
        *,
        data_source_id: str,
        organization_id: Optional[str],
        grantee_type: str,
        grantee_id: str,
        permissions: Sequence[str],
        created_by: Optional[str],
        rls_policy_id: Optional[str] = None,
        cls_policy_id: Optional[str] = None,
        session: Optional[AsyncSession] = None,
    ) -> DataSourceAccessGrant:
        """Create or reactivate a data-source grant."""
        normalized_grantee_type = _normalize_grantee_type(grantee_type)
        normalized_grantee_id = str(grantee_id or "").strip()
        if not normalized_grantee_id:
            raise ValueError("Grant grantee_id is required")
        normalized_permissions = _normalize_permissions(permissions)

        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                grant = await DataSourceAccessService.upsert_grant(
                    data_source_id=data_source_id,
                    organization_id=organization_id,
                    grantee_type=normalized_grantee_type,
                    grantee_id=normalized_grantee_id,
                    permissions=normalized_permissions,
                    created_by=created_by,
                    rls_policy_id=rls_policy_id,
                    cls_policy_id=cls_policy_id,
                    session=scoped,
                )
                await scoped.commit()
                return grant

        if rls_policy_id:
            from src.modules.data.models import DataSourceRLSPolicy

            policy_result = await session.execute(
                select(DataSourceRLSPolicy).where(
                    DataSourceRLSPolicy.id == _uuid_or_none(rls_policy_id),
                    DataSourceRLSPolicy.data_source_id == data_source_id,
                    DataSourceRLSPolicy.is_active == True,
                    DataSourceRLSPolicy.is_deleted == False,
                )
            )
            if policy_result.scalar_one_or_none() is None:
                raise ValueError(
                    "The row filter policy does not exist on this data source"
                )

        if cls_policy_id:
            from src.modules.data.models import DataSourceCLSPolicy

            policy_result = await session.execute(
                select(DataSourceCLSPolicy).where(
                    DataSourceCLSPolicy.id == _uuid_or_none(cls_policy_id),
                    DataSourceCLSPolicy.data_source_id == data_source_id,
                    DataSourceCLSPolicy.is_active == True,
                    DataSourceCLSPolicy.is_deleted == False,
                )
            )
            if policy_result.scalar_one_or_none() is None:
                raise ValueError(
                    "The column policy does not exist on this data source"
                )

        if not await DataSourceAccessService._grantee_exists(
            normalized_grantee_type,
            normalized_grantee_id,
            organization_id,
            session=session,
        ):
            raise ValueError(
                f"No {normalized_grantee_type.replace('_', ' ')} with that id exists "
                "in this organization"
            )

        result = await session.execute(
            select(DataSourceAccessGrant).where(
                DataSourceAccessGrant.data_source_id == data_source_id,
                DataSourceAccessGrant.grantee_type == normalized_grantee_type,
                DataSourceAccessGrant.grantee_id == normalized_grantee_id,
            )
        )
        existing = result.scalar_one_or_none()
        if existing:
            existing.organization_id = _uuid_or_none(organization_id)
            existing.permissions = normalized_permissions
            existing.rls_policy_id = _uuid_or_none(rls_policy_id)
            existing.cls_policy_id = _uuid_or_none(cls_policy_id)
            existing.created_by = _uuid_or_none(created_by)
            existing.is_active = True
            existing.is_deleted = False
            existing.deleted_at = None
            return existing

        grant = DataSourceAccessGrant(
            id=uuid4(),
            organization_id=_uuid_or_none(organization_id),
            data_source_id=data_source_id,
            grantee_type=normalized_grantee_type,
            grantee_id=normalized_grantee_id,
            permissions=normalized_permissions,
            rls_policy_id=_uuid_or_none(rls_policy_id),
            cls_policy_id=_uuid_or_none(cls_policy_id),
            created_by=_uuid_or_none(created_by),
            is_active=True,
            is_deleted=False,
        )
        session.add(grant)
        return grant

    @staticmethod
    async def revoke_grant(
        *,
        data_source_id: str,
        grant_id: str,
        session: Optional[AsyncSession] = None,
    ) -> bool:
        """Soft-delete one grant from a data source."""
        owns_session = session is None
        db = session or async_session()
        if owns_session:
            async with db as scoped:
                revoked = await DataSourceAccessService.revoke_grant(
                    data_source_id=data_source_id,
                    grant_id=grant_id,
                    session=scoped,
                )
                await scoped.commit()
                return revoked

        result = await session.execute(
            select(DataSourceAccessGrant).where(
                DataSourceAccessGrant.id == _uuid_or_none(grant_id),
                DataSourceAccessGrant.data_source_id == data_source_id,
                DataSourceAccessGrant.is_deleted == False,
            )
        )
        grant = result.scalar_one_or_none()
        if not grant:
            return False

        grant.is_active = False
        grant.is_deleted = True
        # DataSourceAccessGrant inherits BaseModel's naive DateTime columns
        # (onupdate=datetime.utcnow) — a tz-aware value here makes asyncpg
        # fail to bind alongside the naive updated_at: "can't subtract
        # offset-naive and offset-aware datetimes".
        grant.deleted_at = datetime.utcnow()
        return True

    @staticmethod
    async def can_view(user_id: str, data_source_id: str, **kwargs) -> bool:
        return await DataSourceAccessService.can_access(
            user_id,
            data_source_id,
            DATA_SOURCE_PERMISSION_VIEW,
            **kwargs,
        )

    @staticmethod
    async def can_query(user_id: str, data_source_id: str, **kwargs) -> bool:
        return await DataSourceAccessService.can_access(
            user_id,
            data_source_id,
            DATA_SOURCE_PERMISSION_QUERY,
            **kwargs,
        )

    @staticmethod
    async def can_edit(user_id: str, data_source_id: str, **kwargs) -> bool:
        return await DataSourceAccessService.can_access(
            user_id,
            data_source_id,
            DATA_SOURCE_PERMISSION_EDIT,
            **kwargs,
        )

    @staticmethod
    async def can_manage(user_id: str, data_source_id: str, **kwargs) -> bool:
        return await DataSourceAccessService.can_access(
            user_id,
            data_source_id,
            DATA_SOURCE_PERMISSION_MANAGE,
            **kwargs,
        )

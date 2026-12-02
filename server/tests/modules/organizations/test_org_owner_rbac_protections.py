"""Tests for Org Owner vs Org Admin RBAC boundaries and single-owner protections."""

from unittest.mock import AsyncMock, MagicMock, patch
from uuid import uuid4

import pytest
from fastapi import HTTPException

from ee.modules.organizations.router import remove_member, update_member_role
from ee.modules.organizations.schemas import MemberRoleUpdate
from src.modules.authentication.rbac.rbac_service import RBACService


@pytest.mark.asyncio
async def test_org_admin_cannot_remove_org_owner():
    org_id = str(uuid4())
    owner_id = str(uuid4())
    admin_id = str(uuid4())

    async def mock_has_role(user_id, role_name, scope, organization_id=None, project_id=None):
        if str(user_id) == owner_id and role_name == "org_owner":
            return True
        return False

    with patch.object(RBACService, "has_role", side_effect=mock_has_role), \
         patch.object(RBACService, "check_permission", new=AsyncMock(return_value=True)):
        with pytest.raises(HTTPException) as exc_info:
            await remove_member(
                organization_id=org_id,
                member_id=owner_id,
                current_user_id=admin_id,
            )
        assert exc_info.value.status_code == 403
        assert "cannot remove an organization owner" in exc_info.value.detail.lower()


@pytest.mark.asyncio
async def test_org_admin_cannot_demote_org_owner():
    org_id = str(uuid4())
    owner_id = str(uuid4())
    admin_id = str(uuid4())

    async def mock_has_role(user_id, role_name, scope, organization_id=None, project_id=None):
        if str(user_id) == owner_id and role_name == "org_owner":
            return True
        return False

    target_role = MagicMock(id=uuid4(), name="org_member")

    with patch.object(RBACService, "has_role", side_effect=mock_has_role), \
         patch.object(RBACService, "check_permission", new=AsyncMock(return_value=True)), \
         patch.object(RBACService, "get_role_by_id", new=AsyncMock(return_value=target_role)):
        with pytest.raises(HTTPException) as exc_info:
            await update_member_role(
                organization_id=org_id,
                member_id=owner_id,
                payload=MemberRoleUpdate(role_id=target_role.id),
                current_user_id=admin_id,
            )
        assert exc_info.value.status_code == 403
        assert "cannot change the role of an organization owner" in exc_info.value.detail.lower()


@pytest.mark.asyncio
async def test_role_change_never_makes_a_second_owner():
    """Giving someone the owner role is refused: ownership moves only through transfer-ownership."""
    org_id = str(uuid4())
    current_owner_id = str(uuid4())

    async def mock_has_role(user_id, role_name, scope, organization_id=None, project_id=None):
        return str(user_id) == current_owner_id and role_name == "org_owner"

    owner_role = MagicMock(id=uuid4())
    owner_role.name = "org_owner"
    mock_update = AsyncMock()
    with patch.object(RBACService, "has_role", side_effect=mock_has_role), \
         patch.object(RBACService, "check_permission", new=AsyncMock(return_value=True)), \
         patch.object(RBACService, "get_role_by_id", new=AsyncMock(return_value=owner_role)), \
         patch("ee.modules.organizations.router.OrganizationService.update_member_role", mock_update):
        with pytest.raises(HTTPException) as exc_info:
            await update_member_role(organization_id=org_id, member_id=str(uuid4()),
                                     payload=MemberRoleUpdate(role_id=owner_role.id), current_user_id=current_owner_id)
    assert exc_info.value.status_code == 400 and "transfer ownership" in exc_info.value.detail.lower()
    mock_update.assert_not_awaited()



@pytest.mark.asyncio
async def test_transfer_needs_the_organization_name_typed():
    from ee.modules.organizations.router import TransferOwnershipIn, transfer_ownership

    org = MagicMock()
    org.name = "Demo Shop"
    with patch("ee.modules.organizations.router.OrganizationService.get_organization", new=AsyncMock(return_value=org)), \
         patch("src.modules.organizations.service.transfer_ownership", new=AsyncMock()) as moved:
        with pytest.raises(HTTPException) as exc_info:
            await transfer_ownership(str(uuid4()), TransferOwnershipIn(new_owner_id=str(uuid4()), confirm_name="Demo"),
                                     current_user_id=str(uuid4()))
        assert exc_info.value.status_code == 400
        moved.assert_not_awaited()


@pytest.mark.asyncio
async def test_transfer_to_yourself_is_refused():
    from ee.modules.organizations.service import transfer_ownership

    same = str(uuid4())
    with pytest.raises(HTTPException) as exc_info:
        await transfer_ownership(str(uuid4()), same, same)
    assert exc_info.value.status_code == 400

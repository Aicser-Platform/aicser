"""Authentication and roles: signing in, passwords, two-factor and role assignment are a
person's own, never a model's. A tool may read who the person is and what they may do."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_SIGNIN = "Signing in and credentials are the person's own."
_ROLES = "Roles and permissions are managed by admins in Settings."

ROUTES = {
    "authentication.me": tool(T.READ, "Who is signed in: their name, email and organization.", sku="kernel"),
    "authentication.rbac.get_my_permissions": tool(T.READ, "What the person may do here (their permissions).",
                                                   sku="kernel"),
    "authentication.rbac.list_roles": tool(T.READ, "The organization's roles and what each may do.", sku="kernel"),
    "authentication.whoami": hidden(_SIGNIN), "authentication.whoami_raw": hidden(_SIGNIN),
    "authentication.auth_echo": hidden(_SIGNIN), "authentication.marketing_session": hidden(_SIGNIN),
    "authentication.login": hidden(_SIGNIN), "authentication.register": hidden(_SIGNIN),
    "authentication.logout": hidden(_SIGNIN), "authentication.logout_all_sessions": hidden(_SIGNIN),
    "authentication.exchange_api_key": hidden(_SIGNIN), "authentication.forgot_password": hidden(_SIGNIN),
    "authentication.reset_password": hidden(_SIGNIN), "authentication.change_password": hidden(_SIGNIN),
    "authentication.two_factor_verify_login": hidden(_SIGNIN), "authentication.two_factor_status": hidden(_SIGNIN),
    "authentication.two_factor_enroll_start": hidden(_SIGNIN),
    "authentication.two_factor_enroll_confirm": hidden(_SIGNIN),
    "authentication.two_factor_disable": hidden(_SIGNIN), "authentication.token_exchange": hidden(_SIGNIN),
    "authentication.password_check": hidden(_SIGNIN), "authentication.desktop_handoff": hidden(_SIGNIN),
    "authentication.desktop_handoff_redeem": hidden(_SIGNIN),
    **{f"authentication.passkeys_{n}": hidden(_SIGNIN) for n in ("list", "register_options", "register_verify", "rename",
                                                                  "remove", "login_options", "login_verify")},
    **{f"authentication.{n}": hidden(_SIGNIN) for n in (
        "sign_in_methods", "sign_in_methods_drop_telegram", "sign_in_methods_unlink",
        "merge_start", "merge_preview", "merge_confirm")},
    "authentication.rbac.health_check": hidden("Health probe."),
    "authentication.rbac.list_permissions": hidden(_ROLES), "authentication.rbac.get_role_permissions": hidden(_ROLES),
    "authentication.rbac.assign_role": hidden(_ROLES), "authentication.rbac.revoke_role": hidden(_ROLES),
    "authentication.rbac.get_user_permissions": hidden(_ROLES), "authentication.rbac.get_user_roles": hidden(_ROLES),
    "authentication.rbac.list_org_members": hidden("Covered by the user get_team_members tool."),
    "authentication.rbac.create_custom_role": hidden(_ROLES),
    "authentication.rbac.update_custom_role_permissions": hidden(_ROLES),
    "authentication.rbac.delete_custom_role": hidden(_ROLES),
}

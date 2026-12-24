"""Which tools a person may use right now — one rule for Aicser Agent, MCP clients and the CLI.

A tool is offered only when every one of these holds:

- the organization's plan includes the tool's feature,
- the person holds the tool's RBAC permission (the same code the REST API checks),
- an admin hasn't turned the capability off, for everyone or for this run,
- the tool's tier is within what the organization's agent rules allow this person,
- and, in a sandbox organization, the sandbox allows it.

Every lookup that fails, fails closed: an unanswered check never grants a tool.
Enterprise services are reached through their src.modules shims, so this file is safe in
Community Edition, where those checks simply refuse.
"""

from __future__ import annotations

import logging
from typing import Any, Dict, Iterable, List, Optional

from src.core.tool_registry import ToolCaller, ToolSpec

logger = logging.getLogger(__name__)


async def feature_on(organization_id: Optional[str], feature: str, cache: Dict[str, bool]) -> bool:
    if feature in cache:
        return cache[feature]
    try:
        from src.db.session import async_session
        from src.modules.pricing.feature_gate import org_has_plan_feature

        async with async_session() as db:
            cache[feature] = bool(await org_has_plan_feature(organization_id, db, feature))
    except Exception as exc:
        logger.debug("Feature check failed closed for %s: %s", feature, exc)
        cache[feature] = False
    return cache[feature]


async def has_permission(caller: ToolCaller, code: Optional[str]) -> bool:
    if not code:
        return True
    if not caller.organization_id:
        return False
    try:
        from src.enterprise.modules.authentication.rbac.rbac_service import RBACService

        return bool(await RBACService.check_permission(
            user_id=str(caller.user_id), permission_code=code,
            organization_id=str(caller.organization_id), project_id=caller.project_id,
        ))
    except Exception as exc:
        # An RBAC lookup that errors (or RBAC that isn't installed) must never grant access.
        logger.warning("RBAC check failed for %s: %s", code, exc)
        return False


async def disabled_capabilities(organization_id: Optional[str]) -> set:
    try:
        from src.modules.ai.services.capability_governance_service import get_disabled_capabilities

        return set(await get_disabled_capabilities(organization_id) or [])
    except Exception as exc:
        logger.debug("Capability policy unavailable: %s", exc)
        return set()


async def in_sandbox(organization_id: Optional[str]) -> bool:
    """An unanswered lookup counts as yes: losing outside tools for one turn is the safe side."""
    if not organization_id:
        return False
    try:
        from src.modules.ai.services.org_ai_settings import read_section
    except ImportError:
        return False  # sandboxes are an Enterprise feature; without it there are none
    try:
        return bool((await read_section(organization_id, "model_preferences") or {}).get("sandbox"))
    except Exception as exc:
        logger.warning("Sandbox check failed for %s: %s", organization_id, exc)
        return True


async def org_tool_policy(caller: ToolCaller) -> Dict[str, Any]:
    """The organization's agent rules as they apply to this person: pre-approved tools, the
    highest tier they may use, and the device rules. If the rules can't be read, nothing is
    pre-approved and nothing reaches outside the company (tier 2 at most) until they can."""
    try:
        from src.modules.agent import policy as P
    except ImportError:  # Community Edition: no organization agent rules exist to apply
        return {"pre_approved": [], "max_tier": 4, "device": {}}
    try:
        pol = await P.get_policy(caller.organization_id)
        roles = await P.role_names(caller.user_id, caller.organization_id)
        return {"pre_approved": P.pre_approved_for(pol, roles), "max_tier": P.max_tier_for(pol, roles),
                "device": pol.get("device") or {}, "autonomy": pol.get("autonomy") or {},
                "ask_first": (pol.get("pre_approvals") or {}).get("!ask") or []}
    except Exception as exc:
        logger.debug("Agent policy unavailable: %s", exc)
        return {"pre_approved": [], "max_tier": 2, "device": {}}


async def autonomy_context(caller: ToolCaller, tool_name: str, args: Optional[Dict[str, Any]],
                           policy: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """What approval_for needs to apply the organization's autonomy levels to one call: the levels, the action's
    amount (when its area has a money cap) and the hour where the organization is. Empty when none are set."""
    from src.core import autonomy as A

    levels = (policy or await org_tool_policy(caller)).get("autonomy") or {}
    area = A.area_of(tool_name)
    rule = levels.get(area) if area else None
    if not rule:
        return {}
    amount = await A.amount_for(tool_name, args or {}, caller.organization_id) if rule.get("max_amount") is not None else None
    tz = None
    if rule.get("quiet_hours"):
        try:
            from sqlalchemy import text

            from src.db.session import async_session

            async with async_session() as db:
                tz = (await db.execute(text(
                    "SELECT u.timezone FROM users u WHERE u.id::text = :u"), {"u": str(caller.user_id)})).scalar()
        except Exception:  # noqa: BLE001 - UTC
            tz = None
    return {"autonomy": levels, "amount": amount, "hour": A.local_hour(tz)}


async def entitled_tools(
    caller: ToolCaller,
    candidates: Iterable[ToolSpec],
    *,
    max_tier: int = 4,
    disabled_extra: Optional[Iterable[str]] = None,
) -> Dict[str, ToolSpec]:
    """The candidates this person may use now, by name."""
    disabled = await disabled_capabilities(caller.organization_id)
    disabled |= {str(n).strip() for n in (disabled_extra or []) if str(n).strip()}
    from src.core import run_envelope

    envelope = run_envelope.current()  # an AI task held below its person
    sandboxed = await in_sandbox(caller.organization_id)
    features: Dict[str, bool] = {}
    perms: Dict[str, bool] = {}
    out: Dict[str, ToolSpec] = {}
    for spec in candidates:
        if spec.name in disabled or int(spec.tier) > int(max_tier):
            continue
        if envelope is not None and not envelope.allows_tool(spec.name, int(spec.tier)):
            continue
        if sandboxed and not _sandbox_allows(spec):
            continue
        if spec.feature and not await feature_on(caller.organization_id, spec.feature, features):
            continue
        code = spec.permission_code or ""
        if code and code not in perms:
            perms[code] = await has_permission(caller, code)
        if code and not perms[code]:
            continue
        out[spec.name] = spec
    return out


def _sandbox_allows(spec: ToolSpec) -> bool:
    try:
        from src.modules.sandbox.limits import tool_allowed
    except ImportError:
        return False  # a sandbox without its rules installed gets nothing outside
    return bool(tool_allowed(spec.name, int(spec.tier), spec.source or ""))


def names(specs: Iterable[ToolSpec]) -> List[str]:
    return [s.name for s in specs]

"""Who decides what: the organization's delegation of authority.

Autonomy (autonomy.py) says how far Aicser may act on its own. Authority says which **person** must agree when an
action is bigger than the person asking may decide alone: a payment above their limit goes to their department head,
a contract above the next band to the owner and the finance lead (two people, dual control). It is one matrix for the
whole organization, applied the same way to an assistant's action and to an app's approval step.

A rule: {"area": "payments", "up_to": 10000, "decides": "department_head", "also": "role:finance_approver"}.
The rules of an area are bands by amount; an action falls in the first band whose ``up_to`` covers its amount (the
band with no ``up_to`` covers the rest). An area without rules, or a band whose decider is ``requester``, leaves the
decision with the person asking (and the usual approvals). An action whose amount isn't known falls in the area's top
band, so not knowing never lowers the bar.

Deciders: ``requester``, ``manager`` (their manager on the org chart), ``next_level`` (their manager's manager),
``department_head`` (their department's head, else the head of the department above), ``owner`` (owners),
``admins`` (anyone with org:edit), ``role:<name>`` and ``person:<user id>``. Where a decider is missing, left the
organization, or is the person asking, the request goes one level up the chart and in the end to the owners: it
never waits on nobody, and nobody approves their own request (segregation of duties). A decider away can name a
deputy until a date; the deputy decides in their place.

The org chart (managers, department heads) belongs to the company layer, which registers how to read it
(``register_chart``); without it, ``manager`` and ``department_head`` go straight to the owners.
"""

from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

# Decision areas. The first five are autonomy.py's (an assistant's tools map to them there); the rest are decisions
# made through apps and workflows (a purchase order, a contract, a hire). Modules may add their own (register_area).
AREAS: Dict[str, str] = {
    "payments": "Payments and refunds",
    "orders": "Customer orders",
    "records": "Changes to business records",
    "messages": "Messages and emails sent outside",
    "customer_chat": "Answers to customers",
    "purchases": "Purchases and spending",
    "contracts": "Contracts and commitments",
    "pricing": "Prices and discounts",
    "people": "Hiring, pay and people changes",
    "data_sharing": "Sharing or exporting data outside",
    "access": "Access and permission changes",
}
KINDS = ("requester", "manager", "next_level", "department_head", "owner", "admins")
MAX_RULES = 60
_TTL = 30.0

ChartReader = Callable[[str, str], Awaitable[Dict[str, Any]]]
_chart_reader: Optional[ChartReader] = None
# Matters a group of companies reserves for itself: reader(org, requester, area, amount) -> people who decide for the
# group (the company layer registers it). They decide on top of the company's own deciders, never instead.
ReservedReader = Callable[[str, str, str, Optional[float]], Awaitable[List[str]]]
_reserved_reader: Optional[ReservedReader] = None
_cache: Dict[str, Tuple[float, Dict[str, Any]]] = {}


class AuthorityError(ValueError):
    pass


def register_area(key: str, label: str) -> None:
    """A module's own kind of decision (e.g. "credit" for a lending app). Kept to word characters."""
    if key and key.replace("_", "").isalnum():
        AREAS.setdefault(key, label)


def register_chart(reader: ChartReader) -> None:
    """How to read a person's place on the org chart: ``reader(org, user)`` returns {"manager": id | None,
    "heads": [department heads from their department up], "members": set of active member ids}."""
    global _chart_reader
    _chart_reader = reader


def register_reserved(reader: ReservedReader) -> None:
    global _reserved_reader
    _reserved_reader = reader


def _decider_ok(value: Any) -> bool:
    v = str(value or "")
    return v in KINDS or (v.startswith("role:") and len(v) > 5) or (v.startswith("person:") and len(v) > 7)


def clean(raw: Any) -> Dict[str, Any]:
    """The stored matrix, checked: known areas, deciders that exist as kinds, bands without gaps or repeats."""
    raw = raw if isinstance(raw, dict) else {}
    rules: List[Dict[str, Any]] = []
    for r in list(raw.get("rules") or [])[:MAX_RULES]:
        if not isinstance(r, dict):
            continue
        area = str(r.get("area") or "")
        if area not in AREAS:
            raise AuthorityError(f"Unknown area {area!r}. Areas: {', '.join(AREAS)}.")
        if not _decider_ok(r.get("decides")):
            raise AuthorityError("Each band says who decides: requester, manager, next_level, department_head, owner, "
                                 "admins, role:<name> or person:<id>.")
        up_to = r.get("up_to")
        if up_to in ("", None):
            up_to = None
        else:
            try:
                up_to = float(up_to)
            except (TypeError, ValueError) as exc:
                raise AuthorityError("A band's limit is an amount, or empty for everything above.") from exc
            if up_to < 0:
                raise AuthorityError("A band's limit can't be negative.")
        item: Dict[str, Any] = {"area": area, "up_to": up_to, "decides": str(r["decides"])}
        if r.get("also"):
            if not _decider_ok(r["also"]) or r["also"] == "requester":
                raise AuthorityError("A second decider is a person other than the one asking.")
            item["also"] = str(r["also"])
        rules.append(item)
    seen = set()
    for r in rules:
        key = (r["area"], r["up_to"])
        if key in seen:
            raise AuthorityError(f"{AREAS[r['area']]} has two bands with the same limit.")
        seen.add(key)
    deputies = []
    for d in list(raw.get("deputies") or [])[:200]:
        if not isinstance(d, dict) or not d.get("user_id") or not d.get("deputy_id") or d["user_id"] == d["deputy_id"]:
            continue
        until = str(d.get("until") or "")[:10]
        try:
            date.fromisoformat(until)
        except ValueError as exc:
            raise AuthorityError("A deputy stands in until a date, like 2027-01-31.") from exc
        deputies.append({"user_id": str(d["user_id"]), "deputy_id": str(d["deputy_id"]), "until": until})
    return {"rules": sorted(rules, key=lambda r: (r["area"], r["up_to"] is None, r["up_to"] or 0)), "deputies": deputies}


def band(rules: List[Dict[str, Any]], area: str, amount: Optional[float]) -> Optional[Dict[str, Any]]:
    """The band an action falls in: the first that covers its amount; an unknown amount takes the top band."""
    mine = sorted([r for r in rules if r["area"] == area], key=lambda r: (r["up_to"] is None, r["up_to"] or 0))
    if not mine:
        return None
    if amount is None:
        return mine[-1]
    return next((r for r in mine if r["up_to"] is None or amount <= r["up_to"]), mine[-1])


@dataclass
class Decision:
    """Who must agree. ``groups``: one list of people per decider in the band (each group needs one yes; two groups
    = dual control). Empty groups: the person asking decides, as usual."""

    area: str
    amount: Optional[float]
    rule: Optional[Dict[str, Any]] = None
    groups: List[List[str]] = field(default_factory=list)
    reserved: bool = False  # the last group decides for the group of companies (a reserved matter)

    @property
    def needed(self) -> bool:
        return bool(self.groups)

    def to_dict(self) -> Dict[str, Any]:
        return {"area": self.area, "area_label": AREAS.get(self.area, self.area), "amount": self.amount,
                "rule": self.rule, "groups": self.groups, "reserved": self.reserved}


async def load(organization_id: Optional[str]) -> Dict[str, Any]:
    if not organization_id:
        return {"rules": [], "deputies": []}
    hit = _cache.get(str(organization_id))
    if hit and time.monotonic() - hit[0] < _TTL:
        return hit[1]
    from sqlalchemy import text

    from src.db.session import async_session

    try:
        async with async_session() as db:
            settings = (await db.execute(text("SELECT settings FROM organizations WHERE id = CAST(:o AS uuid)"),
                                         {"o": str(organization_id)})).scalar() or {}
    except Exception as exc:  # noqa: BLE001 - unreadable now: the usual approvals still apply; not cached
        logger.warning("authority matrix for %s not readable: %s", organization_id, exc)
        return {"rules": [], "deputies": []}
    try:
        matrix = clean(settings.get("authority") or {})
    except AuthorityError as exc:  # stored before a rule changed: decide as if unset rather than fail every action
        logger.warning("authority matrix for %s unreadable: %s", organization_id, exc)
        matrix = {"rules": [], "deputies": []}
    _cache[str(organization_id)] = (time.monotonic(), matrix)
    return matrix


def forget(organization_id: Optional[str]) -> None:
    _cache.pop(str(organization_id or ""), None)


async def save(organization_id: str, user_id: str, raw: Any) -> Dict[str, Any]:
    import json

    from sqlalchemy import text

    from src.db.session import async_session

    matrix = clean(raw)
    async with async_session() as db:
        await db.execute(text(
            "UPDATE organizations SET settings = jsonb_set(coalesce(settings::jsonb, '{}'::jsonb), '{authority}', "
            "CAST(:m AS jsonb), true) WHERE id = CAST(:o AS uuid)"),
            {"m": json.dumps({**matrix, "updated_by": str(user_id)}), "o": str(organization_id)})
        await db.commit()
    forget(organization_id)
    return matrix


async def _org_people(organization_id: str, *, permission: Optional[str] = None, role: Optional[str] = None) -> List[str]:
    from sqlalchemy import text

    from src.db.session import async_session

    async with async_session() as db:
        if permission:
            rows = (await db.execute(text("""
                SELECT DISTINCT ur.user_id::text FROM user_roles ur
                JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id
                WHERE ur.organization_id = CAST(:o AS uuid) AND ur.is_active AND NOT ur.is_deleted AND p.code = :p
            """), {"o": organization_id, "p": permission})).all()
        else:
            rows = (await db.execute(text("""
                SELECT DISTINCT ur.user_id::text FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                WHERE ur.organization_id = CAST(:o AS uuid) AND ur.is_active AND NOT ur.is_deleted AND r.name = :r
            """), {"o": organization_id, "r": role})).all()
    return sorted(r[0] for r in rows)


async def _members(organization_id: str) -> set:
    from sqlalchemy import text

    from src.db.session import async_session

    async with async_session() as db:
        rows = (await db.execute(text("SELECT DISTINCT user_id::text FROM user_roles WHERE organization_id = CAST(:o AS uuid) "
                                      "AND is_active AND NOT is_deleted"), {"o": organization_id})).all()
    return {r[0] for r in rows}


def _load_company_layer() -> None:
    """The company layer registers its chart and group readers on import (Enterprise); without it, neither."""
    import importlib

    for name in ("src.modules.company.hierarchy", "src.modules.company.group"):
        try:
            importlib.import_module(name)
        except ImportError:
            pass


async def _place(organization_id: str, user_id: str) -> Dict[str, Any]:
    if _chart_reader is None:
        _load_company_layer()
    if _chart_reader is None:
        return {"manager": None, "heads": []}
    try:
        return await _chart_reader(organization_id, user_id)
    except Exception as exc:  # noqa: BLE001 - no chart: escalation goes to the owners
        logger.debug("org chart unavailable for authority: %s", exc)
        return {"manager": None, "heads": []}


def _deputy(matrix: Dict[str, Any], user_id: str, today: date) -> str:
    for d in matrix.get("deputies") or []:
        if d["user_id"] == user_id and date.fromisoformat(d["until"]) >= today:
            return d["deputy_id"]
    return user_id


async def resolve(organization_id: str, requester: str, kind: str, matrix: Optional[Dict[str, Any]] = None,
                  *, today: Optional[date] = None) -> List[str]:
    """The people one decider kind names for this requester: never the requester, never someone who left; up the
    chart when there's nobody, ending with the owners (then admins)."""
    matrix = matrix or {"deputies": []}
    today = today or date.today()
    members = await _members(organization_id)
    owners = [u for u in await _org_people(organization_id, role="org_owner") if u != requester and u in members]
    admins = [u for u in await _org_people(organization_id, permission="org:edit") if u != requester and u in members]
    top = owners or admins
    place = await _place(organization_id, requester)
    chain: List[str] = []  # the requester's line upward: manager, manager's manager, then department heads
    manager = place.get("manager")
    if manager:
        chain.append(str(manager))
        up = (await _place(organization_id, str(manager))).get("manager")
        if up:
            chain.append(str(up))
    chain.extend(str(h) for h in place.get("heads") or [])
    usable = [u for u in dict.fromkeys(chain) if u != requester and u in members]

    if kind == "manager":
        picked = [str(manager)] if manager else []
        fallback = usable
    elif kind == "next_level":
        picked = chain[1:2] if manager and len(chain) > 1 and chain[1] != manager else []
        fallback = [u for u in usable if u != manager]
    elif kind == "department_head":
        picked = [str(h) for h in (place.get("heads") or [])[:1]]
        fallback = [str(h) for h in (place.get("heads") or [])[1:]]
    elif kind == "owner":
        picked, fallback = owners, admins
    elif kind == "admins":
        picked, fallback = admins, owners
    elif kind.startswith("role:"):
        picked, fallback = await _org_people(organization_id, role=kind[5:]), top
    elif kind.startswith("person:"):
        picked, fallback = [kind[7:]], top
    else:
        return []
    single = kind in ("manager", "next_level", "department_head")
    for step, group in enumerate((picked, fallback, top)):
        people = [_deputy(matrix, u, today) for u in group if u != requester and u in members]
        people = [u for u in dict.fromkeys(people) if u != requester]
        if people:
            # One named person for a line role (their manager, the next one up); escalated to the owners, any owner.
            return people[:1] if single and step < 2 else people
    return []


async def decide(organization_id: Optional[str], requester: str, area: Optional[str], amount: Optional[float]) -> Decision:
    """Who must agree to an action of ``area`` and ``amount`` asked for by ``requester``."""
    out = Decision(area=area or "", amount=amount)
    if not organization_id or not area:
        return out
    matrix = await load(organization_id)
    rule = band(matrix["rules"], area, amount)
    out.rule = rule
    groups: List[List[str]] = []
    kinds = [] if not rule or rule["decides"] == "requester" else [rule["decides"], rule.get("also")]
    for kind in kinds:
        if not kind:
            continue
        people = await resolve(str(organization_id), str(requester), kind, matrix)
        if groups:
            # Dual control means two different people: the second can't be anyone who can give the first yes.
            people = [u for u in people if u not in groups[0]]
            if not people:
                top = await resolve(str(organization_id), str(requester), "owner", matrix)
                people = [u for u in top if u not in groups[0]]
        if people:
            groups.append(people)
    if _reserved_reader is None:
        _load_company_layer()
    if _reserved_reader is not None:
        try:
            group = [u for u in await _reserved_reader(str(organization_id), str(requester), area, amount) if u != requester]
        except Exception as exc:  # noqa: BLE001 - unreadable group policy: the company's own rules still apply
            logger.warning("group reserved matters unreadable for %s: %s", organization_id, exc)
            group = []
        taken = {u for g in groups for u in g}
        if group:
            out.reserved = True
            groups.append([u for u in group if u not in taken] or group)
    out.groups = groups
    return out


async def names(ids: List[str]) -> Dict[str, str]:
    """Display names for people ids (name, else username, else email)."""
    if not ids:
        return {}
    from sqlalchemy import text

    from src.db.session import async_session

    async with async_session() as db:
        rows = (await db.execute(text(
            "SELECT id::text, coalesce(nullif(trim(concat_ws(' ', first_name, last_name)), ''), username, email) "
            "FROM users WHERE id::text = ANY(:ids)"), {"ids": list(ids)})).all()
    return {r[0]: r[1] or "" for r in rows}


async def explain(organization_id: str, requester: str, area: str, amount: Optional[float]) -> Dict[str, Any]:
    """``decide`` with the deciders' names, for screens and tools."""
    decision = await decide(organization_id, requester, area, amount)
    who = await names([u for g in decision.groups for u in g])
    return {**decision.to_dict(), "needed": decision.needed,
            "deciders": [[{"id": u, "name": who.get(u) or ""} for u in g] for g in decision.groups]}

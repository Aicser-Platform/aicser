"""How far Aicser may act on its own, per area of work, as the organization sets it.

Each area (answering customers, accepting orders, recording, sending messages…) has a level:

  suggest      Aicser only points it out; the person does it (the tool is handed back)
  draft        Aicser prepares it and the person approves each one
  act          Aicser does it on its own within the area's limits; outside them, it asks
  act_report   as act, and it's listed in the day's report

and limits: a money cap per action (``max_amount``) and quiet hours (``quiet_hours`` "21-7", in the organization's
time) when nothing in the area runs on its own. An area left unset keeps each tool's usual approval.

This only ever narrows or widens approvals inside the fixed rules in tool_registry.approval_for: a tier-4 action is
always handed back, secrets or bulk personal data always ask, and anything reaching outside after reading
untrusted content always asks.
"""

from __future__ import annotations

import fnmatch
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional

LEVELS = ("suggest", "draft", "act", "act_report")

# Area → the tools in it (route tools are "<area>__<function>") and how an action's money amount is read.
AREAS: Dict[str, Dict[str, Any]] = {
    "customer_chat": {"label": "Answer customers", "tools": [], "limits": ["quiet_hours"]},
    "orders": {"label": "Accept customer orders", "tools": ["apps__shop_order_status"], "limits": ["max_amount", "quiet_hours"]},
    "payments": {"label": "Mark orders paid", "tools": ["apps__shop_order_paid"], "limits": ["max_amount"]},
    "records": {"label": "Record sales, stock and costs",
                "tools": ["apps__shop_say", "apps__shop_undo", "apps__create_record", "apps__update_record",
                          "apps__bulk_update", "apps__import_records"], "limits": []},
    "messages": {"label": "Send messages and emails",
                 "tools": ["*__send_*", "*__notify*", "notify_*", "send_*", "*_email*"], "limits": ["quiet_hours"]},
}

# What each level means for a call that's within the limits; outside them, act and act_report ask.
_DECISION = {"suggest": "hand_back", "draft": "ask", "act": "allow", "act_report": "allow"}


def area_of(tool_name: str) -> Optional[str]:
    for key, area in AREAS.items():
        if any(fnmatch.fnmatchcase(tool_name, pattern) for pattern in area["tools"]):
            return key
    return None


def clean(raw: Any) -> Dict[str, Any]:
    """The stored form: {area: {"level", "max_amount"?, "quiet_hours"?}} for known areas and levels only."""
    out: Dict[str, Any] = {}
    for key, value in (raw or {}).items() if isinstance(raw, dict) else []:
        if key not in AREAS or not isinstance(value, dict) or value.get("level") not in LEVELS:
            continue
        item: Dict[str, Any] = {"level": value["level"]}
        if "max_amount" in AREAS[key]["limits"] and value.get("max_amount") not in (None, ""):
            try:
                item["max_amount"] = max(0.0, float(value["max_amount"]))
            except (TypeError, ValueError):
                pass
        if "quiet_hours" in AREAS[key]["limits"] and parse_hours(value.get("quiet_hours")):
            item["quiet_hours"] = str(value["quiet_hours"]).strip()
        out[key] = item
    return out


def parse_hours(text: Any) -> Optional[tuple]:
    """ "21-7" → (21, 7); None when it isn't two hours 0–23."""
    try:
        a, b = (int(x) for x in str(text or "").replace(" ", "").split("-"))
        return (a, b) if 0 <= a <= 23 and 0 <= b <= 23 and a != b else None
    except (TypeError, ValueError):
        return None


def in_quiet_hours(rule: Dict[str, Any], hour: int) -> bool:
    span = parse_hours(rule.get("quiet_hours"))
    if not span:
        return False
    a, b = span
    return a <= hour < b if a < b else (hour >= a or hour < b)


def decide(area_rule: Optional[Dict[str, Any]], *, amount: Optional[float] = None, hour: Optional[int] = None) -> Optional[str]:
    """The approval for one action in an area: "allow", "ask", "hand_back", or None (the area isn't set: the tool's
    usual approval applies)."""
    if not area_rule or area_rule.get("level") not in LEVELS:
        return None
    decision = _DECISION[area_rule["level"]]
    if decision != "allow":
        return decision
    cap = area_rule.get("max_amount")
    if cap is not None and (amount is None or amount > float(cap)):
        return "ask"  # over the cap, or an amount that can't be read: the person decides
    if hour is not None and in_quiet_hours(area_rule, hour):
        return "ask"
    return "allow"


def local_hour(tz: Optional[str], now: Optional[datetime] = None) -> int:
    now = now or datetime.now(timezone.utc)
    try:
        from zoneinfo import ZoneInfo

        return now.astimezone(ZoneInfo(tz)).hour if tz else now.hour
    except Exception:  # noqa: BLE001
        return now.hour


def levels_for_ui() -> List[Dict[str, Any]]:
    return [{"key": k, "label": a["label"], "limits": a["limits"]} for k, a in AREAS.items()]


AmountReader = Callable[[Dict[str, Any]], Optional[float]]


# Tools whose money amount isn't in their arguments register an async reader here (EE modules, at import):
# reader(args, organization_id) -> amount or None.
AMOUNT_READERS: Dict[str, Callable[..., Any]] = {}


async def amount_for(tool_name: str, args: Dict[str, Any], organization_id: Optional[str]) -> Optional[float]:
    reader = AMOUNT_READERS.get(tool_name)
    if reader is None:
        for key in ("amount", "total", "price"):
            try:
                if args.get(key) is not None:
                    return float(args[key])
            except (TypeError, ValueError):
                return None
        return None
    try:
        return await reader(args, organization_id)
    except Exception:  # noqa: BLE001 - unknown amount: a cap then asks
        return None

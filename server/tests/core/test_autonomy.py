"""How far Aicser acts on its own per area (src/core/autonomy.py), and how that meets the fixed approval rules."""

from src.core import autonomy as A
from src.core.tool_registry import ALLOW, ASK_EVERY_TIME, HAND_BACK, ToolSpec, ToolTier, approval_for


def _spec(name, tier=ToolTier.INTERNAL):
    return ToolSpec(name=name, description="d", tier=tier, input_schema={"type": "object", "properties": {}},
                    handler=lambda *a, **k: None)


def test_levels_and_limits():
    assert A.decide(None) is None  # unset: the tool's usual approval
    assert A.decide({"level": "suggest"}) == "hand_back" and A.decide({"level": "draft"}) == "ask"
    assert A.decide({"level": "act"}) == "allow"
    capped = {"level": "act", "max_amount": 50000}
    assert A.decide(capped, amount=20000) == "allow" and A.decide(capped, amount=80000) == "ask"
    assert A.decide(capped, amount=None) == "ask"  # an amount that can't be read: the person decides
    quiet = {"level": "act_report", "quiet_hours": "21-7"}
    assert A.decide(quiet, hour=23) == "ask" and A.decide(quiet, hour=3) == "ask" and A.decide(quiet, hour=12) == "allow"


def test_clean_keeps_only_known_areas_levels_and_their_limits():
    got = A.clean({"orders": {"level": "act", "max_amount": "50000", "quiet_hours": "22-6"}, "records": {"level": "act",
                   "max_amount": 5}, "nope": {"level": "act"}, "payments": {"level": "yolo"}})
    assert got == {"orders": {"level": "act", "max_amount": 50000.0, "quiet_hours": "22-6"}, "records": {"level": "act"}}


def test_areas_cover_the_shop_tools():
    assert A.area_of("apps__shop_order_status") == "orders" and A.area_of("apps__shop_say") == "records"
    assert A.area_of("charts__list_charts") is None


def test_autonomy_meets_the_fixed_rules():
    orders = {"orders": {"level": "act", "max_amount": 100}}
    accept = _spec("apps__shop_order_status")
    assert approval_for(accept, autonomy=orders, amount=50, args={}) == ALLOW
    assert approval_for(accept, autonomy=orders, amount=500, args={}) == ASK_EVERY_TIME
    assert approval_for(accept, args={}) == "ask_once"  # unset: the tier's usual approval
    assert approval_for(_spec("apps__shop_order_status"), autonomy={"orders": {"level": "suggest"}}, args={}) == HAND_BACK
    # Nothing widens past the fixed rules: tier 4 is handed back, and outside effects after untrusted content ask.
    assert approval_for(_spec("apps__shop_order_status", ToolTier.IRREVERSIBLE), autonomy=orders, amount=1, args={}) == HAND_BACK
    send = _spec("mail__send_message", ToolTier.EXTERNAL)
    assert approval_for(send, autonomy={"messages": {"level": "act"}}, untrusted_content_seen=True, args={}) == ASK_EVERY_TIME
    assert approval_for(send, autonomy={"messages": {"level": "act"}}, args={}) == ALLOW

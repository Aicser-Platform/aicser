"""Pricing in Community Edition: the product catalog is readable; the rest is the person's own (Enterprise
replaces this module, with its own policy)."""

from src.core.route_catalog import tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    # Same decision as the Enterprise policy, so the two editions never disagree about it.
    "pricing.sku_catalog": tool(T.READ, "Aicser's products (Analyze, Ask, Govern and add-ons) and what each includes.",
                                sku="kernel"),
    "pricing.list_plans": tool(T.READ, "List Aicser editions and plan tiers with their capabilities and limits.", sku="kernel"),
    "pricing.current_plan": tool(T.READ, "Show the current Community Edition plan and deployment tier.", sku="kernel"),
    "pricing.community_usage_summary": tool(T.READ, "Show Community Edition instance usage counts (users, data sources, charts, dashboards).", sku="kernel"),
}

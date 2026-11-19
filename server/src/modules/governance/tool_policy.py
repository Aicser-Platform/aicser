"""Governance overview."""

from src.core.route_catalog import tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "governance.overview": tool(T.READ, "Governance at a glance: certified metrics, labelled columns, row and column "
                                "policies, open incidents and approvals.", sku="govern"),
}

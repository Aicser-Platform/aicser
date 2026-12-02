"""Impact analysis."""

from src.core.route_catalog import tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "impact.impact": tool(T.READ, "What depends on an asset (table, column, metric, recipe, chart): everything that "
                          "would change or break if it changed. Check before editing shared work.", sku="govern"),
}

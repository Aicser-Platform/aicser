"""Which location-analysis routes tools may call."""

from src.core.route_catalog import tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "spatial.capabilities": tool(T.READ, "What location analysis can do here: travel-time routing, catchments, "
                                 "nearest, geocoding.", sku="analyze"),
    "spatial.analyze": tool(T.READ, "Run a location analysis on governed data: catchment areas, nearest sites, "
                            "travel times, clusters.", sku="analyze"),
    "spatial.save_result": tool(T.INTERNAL, "Keep a location analysis result as a dataset for charts, dashboards and "
                                "Ask.", sku="analyze"),
}

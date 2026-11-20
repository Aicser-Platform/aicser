"""Which Drive routes tools may call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "workspace.list_files": tool(
        T.READ,
        "Find the person's files of every kind (docs, slides, sheets, notebooks, saved queries, charts, dashboards, "
        "apps, recipes, pipelines, alerts, models, decisions) by name, kind, folder or recency; each comes with the "
        "link that opens it.",
        sku="kernel",
        core=True,
    ),
    "workspace.export_workspace": hidden("A person exports their workspace from Drive; it can be large."),
}

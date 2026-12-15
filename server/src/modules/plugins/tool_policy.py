"""Which Plug-in routes tools may call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "plugins.get_active_plugins": tool(
        T.READ,
        "List active plug-ins, custom chart visuals, and database connectors enabled for this organization.",
        sku="kernel",
    ),
    "plugins.list_plugins": hidden("Plug-ins settings page for admins."),
    "plugins.update_plugin_enablement": hidden("Admins turn Plug-ins on and off in Settings."),
    "plugins.get_plugin_asset": hidden("Serves Plug-in bundles and files to the app."),
}

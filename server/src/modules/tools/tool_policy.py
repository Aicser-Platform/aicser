"""The tools API is the gateway itself; none of its routes is a tool."""

from src.core.route_catalog import hidden

ROUTES = {
    "tools.list_tools": hidden("The tool catalog itself."),
    "tools.get_tool": hidden("The tool catalog itself."),
    "tools.call_tool": hidden("The gateway that runs tools."),
    "tools.undo_change": hidden("Undo for tool changes, as the person."),
}

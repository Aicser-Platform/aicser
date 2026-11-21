"""Which event routes agents, MCP and the CLI may call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "events.event_types": tool(T.READ, "The events the platform publishes (orders, stock, app records, alerts, agent "
                               "tasks) and what each carries, for setting up a trigger."),
    "events.recent_events": tool(T.READ, "What happened lately in the organization (the event stream), optionally of one type."),
    "events.list_triggers": tool(T.READ, "The organization's triggers: when an event happens, what is done."),
    "events.create_trigger": tool(T.INTERNAL, "When an event of a type happens and its conditions hold, start an Aicser "
                                  "Agent task as the person (action {kind: agent, goal}) or send a message (action "
                                  "{kind: notify, text, telegram_me}). {field} in the words is filled from the event."),
    "events.update_trigger": tool(T.INTERNAL, "Change a trigger or turn it on or off."),
    "events.delete_trigger": hidden("Removing a trigger is the person's to do."),
}

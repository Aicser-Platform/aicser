"""Which notification routes tools may call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "notifications.get_activity_inbox": tool(T.READ, "The person's activity inbox: mentions, approvals waiting, alerts, "
                                             "finished tasks, invitations.", sku="kernel"),
    "notifications.mark_activity_inbox_viewed": hidden("Read state for the app's inbox panel."),
    "notifications.dismiss_activity_tip": hidden("Setup tips in the app."),
    "notifications.push_key": hidden("Browser push setup."),
    "notifications.push_subscribe": hidden("Browser push setup."),
    "notifications.push_unsubscribe": hidden("Browser push setup."),
    "notifications.get_approval_request": tool(T.READ, "One approval request waiting for the person (or that they asked "
                                               "for): what, how much, status.", sku="kernel"),
    "notifications.decide_approval_request": hidden("A person's own approve/decline: never decided by an assistant."),
}

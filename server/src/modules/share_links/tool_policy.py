"""Which share-link routes tools may call. A link shows work outside the signed-in app, so
turning one on asks every time; approving links is an owner's or admin's call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "share_links.get_link": tool(T.READ, "An asset's share link: who it's for (organization or anyone), its state "
                                 "and what it shows.", sku="analyze"),
    "share_links.save_link": tool(T.EXTERNAL, "Turn on or change an asset's share link (organization only, or anyone "
                                  "with the link). It may wait for an approver.", sku="analyze"),
    "share_links.turn_off": tool(T.INTERNAL, "Revoke and disable a public or external share link immediately.", sku="analyze"),
    "share_links.turn_on": tool(T.EXTERNAL, "Turn a share link back on.", sku="analyze"),
    "share_links.organization_links": hidden("Owners and admins review every link in Settings."),
    "share_links.approve": hidden("An owner or admin approves links in Aicser."),
    "share_links.decline": hidden("An owner or admin declines links in Aicser."),
    "share_links.open_link": hidden("Opens a link for its viewer."),
}

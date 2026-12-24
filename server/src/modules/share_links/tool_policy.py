"""Which share-link routes tools may call. A link shows work outside the signed-in app, so
turning one on asks every time; approving links is an owner's or admin's call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "share_links.get_link": tool(T.READ, "An asset's share link: who it's for (organization or anyone), its state, "
                                 "embed snippet, and referral link.", sku="analyze"),
    "share_links.save_link": tool(T.EXTERNAL, "Create or update a governed share link for a chart, dashboard, session, "
                                  "doc, slides, video, picture, app or skill (organization only, or public with optional "
                                  "discoverable gallery listing). Public links follow org approval policy.", sku="analyze"),
    "share_links.turn_off": tool(T.INTERNAL, "Revoke and disable a public or external share link immediately.", sku="analyze"),
    "share_links.turn_on": tool(T.EXTERNAL, "Turn a share link back on.", sku="analyze"),
    "share_links.discover": tool(T.READ, "Browse opt-in public shared artifacts (dashboards, sessions, skills, decks, videos).", sku="analyze"),
    "share_links.my_referral": tool(T.READ, "The person's own personal referral code, invite link, and referral reward summary.", sku="kernel"),
    "share_links.claim_referral": hidden("Called by the sign-up flow to attribute a ?ref= code."),
    "share_links.organization_links": hidden("Owners and admins review every link in Settings."),
    "share_links.approve": hidden("An owner or admin approves links in Aicser."),
    "share_links.decline": hidden("An owner or admin declines links in Aicser."),
    "share_links.open_link": hidden("Opens a link for its viewer."),
    "share_links.frame_sites": hidden("The /s/ page's frame-ancestors header reads a link's allowed domains."),
}

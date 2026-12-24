"""Which feed (shared insights) routes tools may call.

Reading the feed, commenting, reacting and saving are open. Publishing to the feed shows work
to the organization and, once approved, possibly to the public, so it asks first; approvals,
the publishing policy and take-downs are decided by people; deleting stays with a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_PERSON = "Approvals and the publishing policy are decided by people in Aicser."
_PUBLIC = "Signed-out public feed pages."
_DELETE = "Deleting is done by a person in the feed."
_UI = "Feed screen plumbing."
_SKU = "ask"

ROUTES = {
    "feed.get_feed": tool(T.READ, "The organization's shared-insights feed, newest first.", sku=_SKU),
    "feed.get_trending_feed": tool(T.READ, "Shared insights getting the most attention lately.", sku=_SKU),
    "feed.get_saved_feed": tool(T.READ, "Insights the person saved.", sku=_SKU),
    "feed.get_commented_feed": tool(T.READ, "Insights the person commented on.", sku=_SKU),
    "feed.get_feed_item_detail": tool(T.READ, "One shared insight with its chart or table, comments and reactions.",
                                      sku=_SKU),
    "feed.get_activity_feed": tool(T.READ, "Recent activity in the feed (posts, comments, reactions).", sku=_SKU),
    "feed.publish_feed_asset": tool(T.INTERNAL, "Share a chart, dashboard or answer to the organization's feed (it may "
                                    "wait for an approver).", sku=_SKU),
    "feed.publish_feed_from_chat": tool(T.INTERNAL, "Share an answer from a chat to the feed.", sku=_SKU),
    "feed.update_feed_publication_snapshot": tool(T.INTERNAL, "Refresh a shared insight's data snapshot.", sku=_SKU),
    "feed.lookup_feed_publication": tool(T.READ, "Whether an asset is already shared in the feed, and where.",
                                         sku=_SKU),
    "feed.update_feed_post": tool(T.INTERNAL, "Edit the person's own feed post (title, text).", sku=_SKU),
    "feed.add_feed_comment": tool(T.INTERNAL, "Comment on a shared insight.", sku=_SKU),
    "feed.update_feed_comment": tool(T.INTERNAL, "Edit the person's own comment.", sku=_SKU),
    "feed.react_to_feed_item": tool(T.WORKSPACE, "React to a shared insight.", sku=_SKU),
    "feed.react_to_feed_comment": tool(T.WORKSPACE, "Add or toggle an emoji reaction on a shared insight comment.", sku=_SKU),
    "feed.save_feed_item": tool(T.WORKSPACE, "Save or unsave a shared insight for the person.", sku=_SKU),
    "feed.share_feed_item": tool(T.INTERNAL, "Send a shared insight to named people in the organization.", sku=_SKU),
    "feed.toggle_follow_author": tool(T.WORKSPACE, "Follow or unfollow an author's posts.", sku=_SKU),
    "feed.remix_feed_item": tool(T.WORKSPACE, "Copy a shared insight into the person's own work to build on.",
                                 sku=_SKU),
    "feed.list_collections": tool(T.READ, "Feed collections (curated sets of insights).", sku=_SKU),
    "feed.get_collection_detail": tool(T.READ, "A feed collection and its insights.", sku=_SKU),
    "feed.create_collection": tool(T.INTERNAL, "Create a feed collection.", sku=_SKU),
    "feed.update_collection": tool(T.INTERNAL, "Rename a feed collection or change its description.", sku=_SKU),
    "feed.add_collection_item": tool(T.INTERNAL, "Add an insight to a feed collection.", sku=_SKU),
    "feed.update_collection_item": tool(T.INTERNAL, "Change an item's note or position in a collection.", sku=_SKU),
    "feed.remove_collection_item": tool(T.INTERNAL, "Take an insight out of a collection.", sku=_SKU),
    "feed.delete_collection": hidden(_DELETE), "feed.delete_feed_item": hidden(_DELETE),
    "feed.delete_feed_comment": hidden(_DELETE),
    "feed.list_notifications": tool(T.READ, "The person's feed notifications.", sku=_SKU),
    "feed.mark_notification_read": tool(T.WORKSPACE, "Mark a feed notification read.", sku=_SKU),
    "feed.get_publishing_policy": tool(T.READ, "Who approves posts and whether public sharing is allowed.", sku=_SKU),
    "feed.put_publishing_policy": hidden(_PERSON), "feed.take_down_public": hidden(_PERSON),
    "feed.undo_take_down": hidden(_PERSON), "feed.get_approval_queue": hidden(_PERSON),
    "feed.approve_feed_item": hidden(_PERSON), "feed.reject_feed_item": hidden(_PERSON),
    "feed.get_feed_filters": hidden(_UI), "feed.get_feed_sidebar": hidden(_UI), "feed.save_chat_feed_draft": hidden(_UI),
    "feed.get_chat_feed_draft": hidden(_UI), "feed.track_feed_item_view": hidden(_UI),
    "feed.upload_feed_image": hidden("Image upload for the browser."), "feed.get_feed_image": hidden(_UI),
    "feed.get_public_feed": hidden(_PUBLIC), "feed.get_public_trending_feed": hidden(_PUBLIC),
    "feed.get_public_feed_image": hidden(_PUBLIC), "feed.track_public_feed_item_view": hidden(_PUBLIC),
    "feed.get_public_leaderboard": hidden(_PUBLIC), "feed.remix_public_feed_item": hidden(_PUBLIC),
    "feed.get_public_author_profile": hidden(_PUBLIC), "feed.get_public_digest_preview": hidden(_PUBLIC),
    "feed.subscribe_public_digest": hidden(_PUBLIC), "feed.unsubscribe_public_digest": hidden(_PUBLIC),
    "feed.send_public_digest": hidden("Scheduled job hook."), "feed.get_public_feed_item_detail": hidden(_PUBLIC),
}

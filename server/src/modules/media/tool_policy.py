"""Media uploads for feed thumbnails."""

from src.core.route_catalog import hidden

ROUTES = {
    "media.upload_feed_thumbnail": hidden("Image upload for the browser."),
    "media.upload_feed_thumbnail_post": hidden("Image upload for the browser."),
    "media.get_feed_thumbnail": hidden("Image file for the browser."),
}

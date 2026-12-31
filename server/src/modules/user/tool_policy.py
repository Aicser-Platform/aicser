"""Which user-profile and settings routes tools may call. Keys and credentials (API keys, AI
provider keys) are managed by the person in Settings and never pass through a model."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_KEYS = "Keys and credentials are managed by the person in Settings."
_SELF = "The person changes their own profile and settings in Settings."

ROUTES = {
    "user.get_profile": tool(T.READ, "The person's profile: name, email, role, language and time zone.", sku="kernel"),
    "user.get_user_settings": tool(T.READ, "The person's general settings (language, time zone, date format).",
                                   sku="kernel"),
    "user.get_team_members": tool(T.READ, "People in the person's organization, to mention, assign or share with.",
                                  sku="kernel"),
    "user.get_bulk_profiles": tool(T.READ, "Names and avatars for a list of user ids.", sku="kernel"),
    "user.get_brand_config": tool(T.READ, "The person's brand settings (colours, fonts, logo) for reports and decks.",
                                  sku="kernel"),
    "user.get_notification_preferences": tool(T.READ, "How the person wants to be notified.", sku="kernel"),
    "user.update_profile": hidden(_SELF), "user.patch_user_settings": hidden(_SELF),
    "user.get_attention_settings": tool(T.READ, "The person's quiet hours (their own timezone) and the kinds of message "
                                        "they muted.", sku="kernel"),
    "user.put_attention_settings": hidden(_SELF),
    "user.put_notification_preferences": hidden(_SELF), "user.save_brand_config": hidden(_SELF),
    "user.upload_avatar": hidden("Image upload for the browser."),
    "user.get_featurebase_token": hidden("Support-portal sign-in."),
    "user.list_api_keys": hidden(_KEYS), "user.create_api_key": hidden(_KEYS), "user.delete_api_key": hidden(_KEYS),
    "user.get_ai_provider_keys": hidden(_KEYS), "user.save_ai_provider_key": hidden(_KEYS),
    "user.delete_ai_provider_key": hidden(_KEYS), "user.list_ollama_tags": hidden(_KEYS),
    "user.check_local_models": hidden(_KEYS),
    "user.set_ai_model_preference": hidden("Covered by the ai save_model_preference tool."),
    "user.get_ai_model_preference": hidden("Covered by the ai get_model_preference tool."),
}

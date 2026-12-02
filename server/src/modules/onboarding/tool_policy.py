"""Onboarding steps belong to the app's first-run screens."""

from src.core.route_catalog import hidden

_UI = "First-run screens in the app."
ROUTES = {f"onboarding.{name}": hidden(_UI) for name in (
    "get_onboarding_steps", "complete_onboarding", "save_onboarding_progress", "get_onboarding_flow",
    "get_contextual_help", "get_journey", "save_journey", "get_onboarding_status", "get_org_info",
)}

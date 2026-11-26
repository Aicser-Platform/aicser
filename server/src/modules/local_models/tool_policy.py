"""Local models are a person's own setup of their machine: no tool may change or probe it."""
from src.core.route_catalog import hidden

_SETUP = "Settings › AI providers › Local models: setting up the machine is the person's own step."

ROUTES = {f"local_models.{name}": hidden(_SETUP) for name in (
    "overview", "detect", "look", "pull", "pull_progress", "pull_cancel", "remove", "search", "files", "catalog",
    "download", "download_progress")}

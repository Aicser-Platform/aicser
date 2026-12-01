"""Which Plug-in routes tools may call."""

from src.core.route_catalog import hidden

ROUTES = {
    "plugins.get_active_plugins": hidden("The app loads the org's active Plug-ins at start-up."),
    "plugins.list_plugins": hidden("Plug-ins settings page for admins."),
    "plugins.update_plugin_enablement": hidden("Admins turn Plug-ins on and off in Settings."),
    "plugins.get_plugin_asset": hidden("Serves Plug-in bundles and files to the app."),
}

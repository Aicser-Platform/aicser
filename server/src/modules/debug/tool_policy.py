"""Debug endpoints."""

from src.core.route_catalog import hidden

ROUTES = {
    "debug.client_error": hidden("Client error reporting."),
    "debug.client_error_last": hidden("Client error reporting."),
    "debug.eval_clear_caches": hidden("Evaluation tooling."),
}

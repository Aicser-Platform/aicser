"""Which Community Edition AI routes agents, MCP clients and the CLI may call."""

from src.core.route_catalog import hidden

ROUTES = {
    "ai.list_models": hidden("Model availability for the Community Edition UI; governed tools handle model calls."),
    "ai.model_status": hidden("Model download/readiness probe for the Community Edition UI."),
    "ai.generate_text_to_sql": hidden("Legacy CE text-to-SQL endpoint; agents use the governed query_data tool instead."),
}

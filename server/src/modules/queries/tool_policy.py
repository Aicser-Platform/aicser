"""Which saved-query routes tools may call (running SQL is the governed run_query tool)."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_DELETE = "Deleting is done by a person in the SQL editor."
_COMPAT = "Duplicate path kept for older clients."
_SKU = "analyze"

ROUTES = {
    "queries.list_saved_queries": tool(T.READ, "Saved SQL queries in the project: name, SQL, data source and folder.",
                                       sku=_SKU),
    "queries.save_query": tool(T.INTERNAL, "Save a SQL query for the project.", sku=_SKU),
    "queries.update_saved_query": tool(T.INTERNAL, "Change a saved query's SQL, name or description.", sku=_SKU),
    "queries.list_saved_query_versions": tool(T.READ, "A saved query's version history.", sku=_SKU),
    "queries.delete_saved_query": hidden(_DELETE),
    "queries.list_query_collections": tool(T.READ, "Saved-query folders.", sku=_SKU),
    "queries.create_query_collection": tool(T.INTERNAL, "Create a saved-query folder.", sku=_SKU),
    "queries.rename_query_collection": tool(T.INTERNAL, "Rename a saved-query folder.", sku=_SKU),
    "queries.delete_query_collection": hidden(_DELETE),
    "queries.assign_saved_query_collection": tool(T.INTERNAL, "File a saved query in a folder.", sku=_SKU),
    "queries.get_query_tabs": hidden("Editor tabs for the app."),
    "queries.save_query_tabs": hidden("Editor tabs for the app."),
    "queries.get_execution_history": tool(T.READ, "The person's recent query runs: SQL, rows, time and errors.",
                                          sku=_SKU),
    "queries.append_execution_history": hidden("History is written by the editor."),
    "queries.delete_execution_history_item": hidden(_DELETE),
    "queries.list_schedules": tool(T.READ, "Scheduled queries and when they run.", sku=_SKU),
    "queries.create_schedule": tool(T.INTERNAL, "Schedule a saved query to run on its own.", sku=_SKU),
    "queries.create_snapshot": tool(T.INTERNAL, "Run SQL and keep the result as a named snapshot.", sku=_SKU),
    "queries.list_snapshots": tool(T.READ, "Saved query snapshots.", sku=_SKU),
    "queries.get_snapshot": tool(T.READ, "One query snapshot with its rows.", sku=_SKU),
    "queries.update_snapshot": tool(T.INTERNAL, "Rename a query snapshot or change its notes.", sku=_SKU),
    "queries.delete_snapshot": hidden(_DELETE),
    "queries.create_snapshot_compat": hidden(_COMPAT), "queries.list_snapshots_compat": hidden(_COMPAT),
    "queries.get_snapshot_compat": hidden(_COMPAT), "queries.update_snapshot_compat": hidden(_COMPAT),
}

"""Which chart routes tools may call.

Saving, reading and changing charts are covered by the hand-written save_chart, get_chart and
update_chart tools. Most of this router is the legacy chart builder, the old dashboard routes
(now under /api/dashboards), experimental chart generators and embed endpoints; those stay
hidden so a model sees one current tool per job.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_LEGACY = "Legacy route; the current one is under /api/chart or /api/dashboards."
_GEN = "Chart generation is covered by save_chart and the ask tool."
_EMBED = "Embed payload for shared views."
_DELETE = "Deleting is done by a person in Charts."
_SKU = "analyze"

ROUTES = {
    "charts.standalone_list_charts": tool(T.READ, "Charts in the library the person can open: title, type, data "
                                          "source and collection.", sku=_SKU),
    "charts.standalone_get_chart": hidden("Covered by the get_chart tool."),
    "charts.standalone_create_chart": hidden("Covered by the save_chart tool."),
    "charts.standalone_update_chart": hidden("Covered by the update_chart tool."),
    "charts.standalone_delete_chart": hidden(_DELETE),
    "charts.standalone_restore_chart": tool(T.INTERNAL, "Undo a chart's deletion.", sku=_SKU),
    "charts.standalone_execute_chart": tool(T.READ, "Run a saved chart's query and return its data.", sku=_SKU),
    "charts.standalone_execute_adhoc_chart": tool(T.READ, "Run a chart definition (query, type, encodings) without "
                                                  "saving it, to check what it would show.", sku=_SKU),
    "charts.standalone_touch_chart": hidden("Recently-viewed tracking for the app."),
    "charts.standalone_favorite_chart": tool(T.WORKSPACE, "Star or unstar a chart for the person.", sku=_SKU),
    "charts.list_chart_collections": tool(T.READ, "Chart collections (folders) and what's in them.", sku=_SKU),
    "charts.create_chart_collection": tool(T.INTERNAL, "Create a chart collection.", sku=_SKU),
    "charts.update_chart_collection": tool(T.INTERNAL, "Rename a chart collection or change what's in it.", sku=_SKU),
    "charts.delete_chart_collection": hidden(_DELETE),
    "charts.get_supported_chart_types": tool(T.READ, "Chart types Aicser draws, with what data each fits.", sku=_SKU),
    "charts.get_chart_recommendations": tool(T.READ, "The chart types that suit a given set of columns and rows.",
                                             sku=_SKU),
    "charts.world_countries": tool(T.READ, "Countries with their ISO codes, for map charts.", sku=_SKU),
    "charts.country_levels": tool(T.READ, "A country's administrative levels (provinces, districts…) for map charts.",
                                  sku=_SKU),
    "charts.country_areas": tool(T.READ, "The areas at one administrative level of a country, for map charts.",
                                 sku=_SKU),
    "charts.export_dashboard": tool(T.WORKSPACE, "Render a dashboard as PNG, PDF or HTML.", sku=_SKU),
    "charts.share_dashboard": tool(T.INTERNAL, "Share a dashboard with people in the organization.", sku=_SKU),
    "charts.get_dashboard_templates": tool(T.READ, "Dashboard templates: the built-in samples and the organization's "
                                           "own.", sku=_SKU),
    "charts.create_dashboard_from_template": tool(T.INTERNAL, "Create a dashboard from a template, on a chosen data "
                                                  "source.", sku=_SKU),
    "charts.save_dashboard_as_template_endpoint": tool(T.INTERNAL, "Save a dashboard's layout and widgets as a "
                                                       "reusable template for the organization.", sku=_SKU),
    "charts.update_dashboard_template_endpoint": tool(T.INTERNAL, "Change a saved dashboard template.", sku=_SKU),
    "charts.delete_dashboard_template_endpoint": hidden(_DELETE),

    "charts.get_all": hidden(_LEGACY), "charts.get": hidden(_LEGACY), "charts.create": hidden(_LEGACY),
    "charts.save_chart": hidden(_LEGACY), "charts.list_charts": hidden(_LEGACY), "charts.get_chart": hidden(_LEGACY),
    "charts.update_chart": hidden(_LEGACY), "charts.delete_chart": hidden(_LEGACY),
    "charts.export_chart": hidden(_LEGACY), "charts.import_chart": hidden(_LEGACY), "charts.share_chart": hidden(_LEGACY),
    "charts.get_project_dashboards": hidden(_LEGACY), "charts.create_project_dashboard": hidden(_LEGACY),
    "charts.get_project_dashboard": hidden(_LEGACY), "charts.update_project_dashboard": hidden(_LEGACY),
    "charts.delete_project_dashboard": hidden(_LEGACY), "charts.create_dashboard": hidden(_LEGACY),
    "charts.debug_create_dashboard": hidden("Development-only route."),
    "charts.list_dashboards": hidden(_LEGACY), "charts.get_dashboard": hidden(_LEGACY),
    "charts.update_dashboard": hidden(_LEGACY), "charts.delete_dashboard": hidden(_LEGACY),
    "charts.create_widget": hidden(_LEGACY), "charts.list_widgets": hidden(_LEGACY),
    "charts.update_widget": hidden(_LEGACY), "charts.delete_widget": hidden(_LEGACY),
    "charts.publish_dashboard": hidden(_LEGACY), "charts.get_plan_limits": hidden("Plan usage shown in Billing."),
    "charts.generate_mcp_chart": hidden(_GEN), "charts.generate_chart": hidden(_GEN),
    "charts.generate_chart_from_file": hidden(_GEN), "charts.ai_data_modeling": hidden(_GEN),
    "charts.approve_schema": hidden(_GEN), "charts.integrated_chat_to_chart": hidden(_GEN),
    "charts.generate_chart_with_mcp": hidden(_GEN), "charts.get_mcp_chart_recommendations": hidden(_GEN),
    "charts.get_learning_insights": hidden("Operator metrics."), "charts.get_performance_metrics": hidden("Operator metrics."),
    "charts.get_mcp_status": hidden("Operator status."), "charts.test_mcp_connection": hidden("Operator status."),
    "charts.create_dashboard_embed": hidden(_EMBED), "charts.serve_embedded_dashboard": hidden(_EMBED),
    "charts.get_dashboard_for_embed": hidden(_EMBED), "charts.get_chart_for_embed": hidden(_EMBED),
}

"""Which dashboard routes tools may call.

Creating, reading and changing dashboards are covered by the hand-written create_dashboard,
get_dashboard and update_dashboard tools (with preview, verify and undo), and charts by
save_chart, get_chart and update_chart, so those routes stay hidden. Making a dashboard public
to anyone with the link reaches outside the company and asks every time; deleting stays with
a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_DELETE = "Deleting is done by a person in Dashboards."
_SKU = "analyze"

ROUTES = {
    "dashboards.list_views": tool(T.READ, "A dashboard's saved views (the person's own and shared ones): parameters, "
                                  "filters and page under a name.", sku=_SKU),
    "dashboards.create_view": hidden("A person saves a view of a dashboard from its Views menu."),
    "dashboards.update_view": hidden("A person renames, shares or stars their own view."),
    "dashboards.delete_view": hidden("A person deletes their own view."),
    "dashboards.get_dashboard_freshness": tool(T.READ, "How fresh a dashboard's data is: when its sources last refreshed "
                                                "on their schedules and whether any may be out of date.", sku=_SKU),
    "dashboards.get_parameter_options": tool(T.READ, "The choices a dashboard parameter offers (fixed, or read from the "
                                              "data with the viewer's access).", sku=_SKU),
    "dashboards.list_dashboards": tool(T.READ, "Dashboards the person can open (paged), with owner, collection and "
                                       "when each was last viewed.", sku=_SKU),
    "dashboards.create_dashboard": hidden("Covered by the create_dashboard tool."),
    "dashboards.get_dashboard": hidden("Covered by the get_dashboard tool."),
    "dashboards.update_dashboard": hidden("Covered by the update_dashboard tool."),
    "dashboards.delete_dashboard": hidden(_DELETE),
    "dashboards.restore_dashboard": tool(T.INTERNAL, "Undo a dashboard's deletion.", sku=_SKU),
    "dashboards.touch_dashboard": hidden("Recently-viewed tracking for the app."),
    "dashboards.dashboard_branding": hidden("Logo and name for the shared and embedded viewer."),
    "dashboards.favorite_dashboard": tool(T.WORKSPACE, "Star or unstar a dashboard for the person.", sku=_SKU),
    "dashboards.refresh_dashboard": tool(T.READ, "Run every chart on a dashboard now and return each one's data.",
                                         sku=_SKU),
    "dashboards.dashboard_filter_options": tool(T.READ, "The values a dashboard filter offers (distinct values, "
                                                "cascading from other filters).", sku=_SKU),
    "dashboards.dashboard_filter_field_stats": tool(T.READ, "Minimum and maximum of a numeric dashboard filter.",
                                                    sku=_SKU),
    "dashboards.get_dashboard_build_progress": hidden("Progress polling for the dashboard studio."),
    "dashboards.stream_dashboard_build_progress": hidden("Live event stream for the browser."),
    "dashboards.get_dashboard_embed": hidden("Embed payload for shared views."),
    "dashboards.publish_dashboard": tool(T.EXTERNAL, "Make a dashboard public to anyone with its link, or private "
                                         "again.", sku=_SKU),

    "dashboards.charts.create_chart": hidden("Covered by save_chart, then dashboards link_chart."),
    "dashboards.charts.link_chart": tool(T.INTERNAL, "Place a saved chart on a dashboard (the same chart, shared with "
                                         "the library).", sku=_SKU),
    "dashboards.charts.unlink_chart": tool(T.INTERNAL, "Take a chart off a dashboard (it stays in the library).",
                                           sku=_SKU),
    "dashboards.charts.list_charts": tool(T.READ, "The charts on a dashboard with their type, query and position.",
                                          sku=_SKU),
    "dashboards.charts.get_chart": hidden("Covered by the get_chart tool."),
    "dashboards.charts.update_chart": hidden("Covered by the update_chart tool."),
    "dashboards.charts.delete_chart": tool(T.INTERNAL, "Remove a chart from a dashboard.", sku=_SKU),
    "dashboards.charts.get_chart_layout": tool(T.READ, "Where a chart sits on a dashboard (x, y, width, height).",
                                               sku=_SKU),
    "dashboards.charts.update_chart_layout": tool(T.INTERNAL, "Move or resize a chart on a dashboard.", sku=_SKU),
    "dashboards.charts.execute_chart": tool(T.READ, "Run a dashboard chart's query and return its data.", sku=_SKU),
    "dashboards.charts.execute_chart_with_filters": tool(T.READ, "Run a dashboard chart with dashboard filters "
                                                         "applied.", sku=_SKU),

    "dashboards.list_pages": tool(T.READ, "A dashboard's pages (tabs) in order.", sku=_SKU),
    "dashboards.create_page": tool(T.INTERNAL, "Add a page (tab) to a dashboard.", sku=_SKU),
    "dashboards.reorder_pages": tool(T.INTERNAL, "Reorder a dashboard's pages.", sku=_SKU),
    "dashboards.update_page": tool(T.INTERNAL, "Rename a dashboard page or change its layout and filters.", sku=_SKU),
    "dashboards.delete_page": hidden(_DELETE),
    "dashboards.list_versions": tool(T.READ, "A dashboard's saved versions.", sku=_SKU),
    "dashboards.create_version": tool(T.INTERNAL, "Save the dashboard's current state as a named version.", sku=_SKU),
    "dashboards.get_version": tool(T.READ, "A dashboard as it was in one saved version.", sku=_SKU),
    "dashboards.delete_version": hidden(_DELETE),
    "dashboards.list_comments": tool(T.READ, "Comments on a dashboard and its charts.", sku=_SKU),
    "dashboards.create_comment": tool(T.INTERNAL, "Comment on a dashboard or one of its charts (others see it).",
                                      sku=_SKU),
    "dashboards.update_comment": tool(T.INTERNAL, "Edit or resolve a dashboard comment.", sku=_SKU),
    "dashboards.delete_comment": hidden(_DELETE),
    "dashboards.list_dashboard_collections": tool(T.READ, "Dashboard collections (folders) and what's in them.",
                                                  sku=_SKU),
    "dashboards.create_dashboard_collection": tool(T.INTERNAL, "Create a dashboard collection.", sku=_SKU),
    "dashboards.update_dashboard_collection": tool(T.INTERNAL, "Rename a dashboard collection or change what's in "
                                                   "it.", sku=_SKU),
    "dashboards.delete_dashboard_collection": hidden(_DELETE),
    "dashboards.list_revisions": tool(T.READ, "The change history of a chart, dashboard or alert: who changed what, "
                                      "when.", sku=_SKU),
    "dashboards.restore_revision": tool(T.INTERNAL, "Restore a chart, dashboard or alert to an earlier revision.",
                                        sku=_SKU),
}

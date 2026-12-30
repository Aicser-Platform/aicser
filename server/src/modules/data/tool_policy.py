"""Which data-source routes tools may call.

- Anything that carries connection credentials (connect, test, warehouses, Kafka, Delta/Iceberg)
  is entered by a person in Connections: secrets never pass through a model.
- Row and column security, access grants and RLS attributes decide who sees what; people set
  them on the data source. A tool may explain the person's own row access.
- Queries run through the governed run_query and ask tools (QueryIdentity + RLS rewrite), so
  the raw execution routes stay hidden; so do the listing and schema routes those tools cover.
- Creating or refreshing objects in the customer's own database reaches outside Aicser and asks
  every time; dropping them stays with a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_CRED = "Takes connection credentials; a person connects sources in Connections."
_GOVERN = "Row/column security and access decide who sees what; a person sets them on the data source."
_QUERY = "Queries run through the governed run_query and ask tools, which apply row and column security."
_LEGACY = "Legacy route for an older screen."
_DELETE = "Deleting is done by a person in Connections."
_SKU = "analyze"

ROUTES = {
    "data.check_relationship": tool(T.READ, "Check a join before saving it: that its tables and columns exist, how many "
                                    "rows match and whether keys repeat.", sku=_SKU),
    "data.understanding.get_understanding": tool(T.READ, "What was understood about a data source: column roles, "
                                                 "personal data, checked joins, starter metrics and suggestions.", sku=_SKU),
    "data.understanding.run_again": tool(T.INTERNAL, "Run the understanding pass over a data source again.", sku=_SKU),
    "data.understanding.accept": hidden("A person accepts suggestions on the data source's page."),
    "data.get_refresh": tool(T.READ, "A data source's refresh: its schedule, moving date window, last and next refresh, "
                             "and whether its data may be out of date.", sku=_SKU),
    "data.set_refresh": hidden("A person sets when a source refreshes, on the data source's page."),
    "data.run_refresh": tool(T.INTERNAL, "Refresh a data source now: re-read its tables, refresh its saved views and "
                             "re-run the dashboards on it.", sku=_SKU),
    # Sources: covered, credentials, legacy
    "data.get_data_sources": hidden("Covered by the governed list_data_sources tool."),
    "data.link_sources": hidden("Prepares the sources a person ticked in the picker; questions link them on their own."),
    "data.get_data_source": hidden("Covered by the governed describe_data_source tool."),
    "data.get_data_source_schema": hidden("Covered by the governed describe_data_source tool."),
    "data.get_semantic_layer_for_source": hidden(_LEGACY),
    "data.test_database_connection": hidden(_CRED), "data.connect_database": hidden(_CRED),
    "data.test_google_sheet_connection": hidden(_CRED), "data.create_data_source": hidden(_CRED),
    "data.create_data_source_via_project_path": hidden(_CRED),
    "data.update_data_source": hidden(_CRED), "data.update_data_source_put": hidden(_CRED),
    "data.update_data_source_via_project_path": hidden(_CRED),
    "data.update_data_source_via_project_path_put": hidden(_CRED),
    "data.connect_enterprise_warehouse_legacy": hidden(_CRED), "data.test_warehouse_connection": hidden(_CRED),
    "data.connect_warehouse": hidden(_CRED), "data.test_enterprise_connection": hidden(_CRED),
    "data.create_enterprise_connection": hidden(_CRED), "data.test_delta_iceberg_connection": hidden(_CRED),
    "data.connect_delta_iceberg": hidden(_CRED), "data.test_kafka_brokers": hidden(_CRED),
    "data.create_stream": hidden(_CRED),
    "data.upload_file": hidden("File upload for the browser."),
    "data.delete_data_source": hidden(_DELETE), "data.delete_data_source_via_project_path": hidden(_DELETE),
    "data.cleanup_file_data_retention": hidden("Retention job run by the platform."),
    "data.health_check": hidden("Health probe for monitoring."),
    "data.patch_business_metadata": tool(T.INTERNAL, "Describe a data source for people and AI: column descriptions, "
                                         "measures, dimensions and business terms.", sku=_SKU),
    "data.create_data_source_snapshot": tool(T.INTERNAL, "Keep a snapshot of a data source's current data.",
                                             sku=_SKU),
    "data.get_data_source_data": tool(T.READ, "Rows of an uploaded file data source (paged).", sku=_SKU),
    "data.list_enterprise_connections": tool(T.READ, "The person's own enterprise warehouse connections (no secrets).",
                                             sku=_SKU),
    "data.get_enterprise_schema": tool(T.READ, "Tables and columns of an enterprise warehouse connection.", sku=_SKU),
    "data.get_supported_databases": tool(T.READ, "Database and warehouse types Aicser can connect to.", sku=_SKU),

    # Security and access (people set them)
    "data.list_data_source_access_grants": hidden(_GOVERN),
    "data.upsert_data_source_access_grant": hidden(_GOVERN),
    "data.revoke_data_source_access_grant": hidden(_GOVERN),
    "data.list_data_source_rls_policies": hidden(_GOVERN),
    "data.create_data_source_rls_policy": hidden(_GOVERN),
    "data.update_data_source_rls_policy": hidden(_GOVERN),
    "data.update_data_source_rls_policy_put": hidden(_GOVERN),
    "data.delete_data_source_rls_policy": hidden(_GOVERN),
    "data.list_data_source_cls_policies": hidden(_GOVERN),
    "data.create_data_source_cls_policy": hidden(_GOVERN),
    "data.suggest_data_source_cls_policy": hidden(_GOVERN),
    "data.update_data_source_cls_policy": hidden(_GOVERN),
    "data.update_data_source_cls_policy_put": hidden(_GOVERN),
    "data.delete_data_source_cls_policy": hidden(_GOVERN),
    "data.get_project_rls_attributes": hidden(_GOVERN),
    "data.update_project_rls_attribute": hidden(_GOVERN),
    "data.preview_data_source_rls_policy": hidden(_GOVERN),
    "data.explain_access_for_member": hidden(_GOVERN),
    "data.get_my_data_source_row_access": tool(T.READ, "Which rows of a data source the person can see, and the rules "
                                               "that decide it.", sku=_SKU),

    # Queries (governed tools)
    "data.query_data_source": hidden(_QUERY), "data.execute_multi_engine_query": hidden(_QUERY),
    "data.execute_parallel_queries": hidden(_QUERY), "data.execute_enterprise_query": hidden(_QUERY),
    "data.export_query_results": hidden("File export for the browser; tools return rows directly."),
    "data.analyze_query": tool(T.READ, "The database's plan for a SQL query (EXPLAIN) with suggestions to make it "
                               "faster.", sku=_SKU),

    # Views in the customer's database
    "data.list_views": tool(T.READ, "Database views of a source, with their columns.", sku=_SKU),
    "data.list_materialized_views": tool(T.READ, "Materialized views of a PostgreSQL source.", sku=_SKU),
    "data.create_materialized_view": tool(T.EXTERNAL, "Create a materialized view from SQL in the customer's own "
                                          "PostgreSQL database.", sku=_SKU),
    "data.refresh_materialized_view": tool(T.EXTERNAL, "Refresh a materialized view in the customer's own database.",
                                           sku=_SKU),
    "data.drop_materialized_view": hidden(_DELETE),

    # Data model: relationships and calculated fields
    "data.list_relationships": tool(T.READ, "How a data source's tables join (relationships with keys and "
                                    "cardinality).", sku=_SKU),
    "data.create_relationship": tool(T.INTERNAL, "Define how two tables of a data source join.", sku=_SKU),
    "data.update_relationship": tool(T.INTERNAL, "Change a table relationship's keys or cardinality.", sku=_SKU),
    "data.delete_relationship": hidden(_DELETE),
    "data.auto_detect_relationships": tool(T.READ, "Suggest how a data source's tables join, from keys and names.",
                                           sku=_SKU),
    "data.list_calc_fields": tool(T.READ, "Calculated fields defined on a data source.", sku=_SKU),
    "data.create_calc_field": tool(T.INTERNAL, "Add a calculated field (an expression over columns) to a data source.",
                                   sku=_SKU),
    "data.delete_calc_field": hidden(_DELETE),
    "data.get_model_context": tool(T.READ, "A data source's model in one view: relationships, metrics, dimensions and "
                                   "calculated fields.", sku=_SKU),
    "data.export_schema": tool(T.READ, "A data source's schema as JSON, YAML or SQL DDL.", sku=_SKU),

    # Streams
    "data.list_streams": tool(T.READ, "Streaming sources (Kafka into ClickHouse) and their state.", sku=_SKU),
    "data.get_stream_status": tool(T.READ, "A stream's consumer lag and throughput.", sku=_SKU),
    "data.test_stream": hidden("Debug peek at a stream's raw rows."),
    "data.delete_stream": hidden(_DELETE),

    # Legacy modeling, Cube and generators
    "data.chat_to_chart_workflow": hidden(_LEGACY), "data.intelligent_data_modeling": hidden(_LEGACY),
    "data.submit_modeling_feedback": hidden(_LEGACY), "data.get_learned_patterns": hidden(_LEGACY),
    "data.analyze_data_source_for_cube": hidden(_LEGACY), "data.deploy_cube_schema": hidden(_LEGACY),
    "data.get_modeling_types": hidden(_LEGACY), "data.deploy_cube_schema_to_server": hidden(_LEGACY),
    "data.generate_chart_from_cube": hidden(_LEGACY), "data.preview_chart_from_rows": hidden(_LEGACY),
    "data.get_deployed_cubes": hidden(_LEGACY), "data.generate_data_insights": hidden("Covered by the ask tool."),
}

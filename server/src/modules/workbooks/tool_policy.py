"""Which Aicser Sheet (workbook) routes tools may call.

Reading, writing, formatting and creating sheets are covered by the hand-written sheet tools
(read_sheet, write_sheet, format_cells, create_sheet, describe_workbook, trace_formula), so those
routes stay hidden. Certification is decided by a certifier; deleting stays with a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_DELETE = "Deleting is done by a person in Sheets."
_SKU = "analyze"

ROUTES = {
    "workbooks.list_workbooks": tool(T.READ, "Sheets (workbooks) in the current project: the person's own and the "
                                     "ones shared with them.", sku=_SKU),
    "workbooks.get_workbook": hidden("Covered by the read_sheet and describe_workbook tools."),
    "workbooks.update_workbook": hidden("Covered by the write_sheet and format_cells tools."),
    "workbooks.create_workbook": hidden("Covered by the create_sheet tool."),
    "workbooks.import_workbook": hidden("File upload (.xlsx) for the browser."),
    "workbooks.duplicate_workbook": tool(T.WORKSPACE, "Make the person's own copy of a workbook.", sku=_SKU),
    "workbooks.export_xlsx": hidden("A file download for the browser; use export_document for files."),
    "workbooks.dedupe_workbook_file_sources": hidden("Maintenance for duplicate file sources."),
    "workbooks.delete_workbook": hidden(_DELETE),
    "workbooks.restore_workbook": tool(T.INTERNAL, "Undo a workbook's deletion.", sku=_SKU),
    "workbooks.sync_workbook_datasource": tool(T.INTERNAL, "Make a workbook queryable as a data source, so Ask, "
                                               "charts and dashboards can use its sheets.", sku=_SKU),
    "workbooks.list_versions": tool(T.READ, "A workbook's saved history, newest first.", sku=_SKU),
    "workbooks.get_version": tool(T.READ, "A workbook as it was at one saved point.", sku=_SKU),
    "workbooks.restore_version": tool(T.INTERNAL, "Put a workbook back to a saved point (the current state is kept "
                                      "in its history).", sku=_SKU),
    "workbooks.get_settings": tool(T.READ, "A workbook's settings: refresh, sharing and certification.", sku=_SKU),
    "workbooks.put_settings": tool(T.INTERNAL, "Change a workbook's settings.", sku=_SKU),
    "workbooks.lint_secrets": tool(T.READ, "Find passwords, keys or tokens typed into a workbook's cells.", sku=_SKU),
    "workbooks.get_audit": tool(T.READ, "Who opened, changed, ran or shared a workbook, and when.", sku=_SKU),
    "workbooks.export_audit_csv": hidden("Compliance export done by a person."),
    "workbooks.certification_submit": tool(T.INTERNAL, "Ask for a workbook to be certified.", sku=_SKU),
    "workbooks.certification_approve": hidden("A certifier decides in Aicser."),
    "workbooks.certification_reject": hidden("A certifier decides in Aicser."),
    "workbooks.git_export": tool(T.EXTERNAL, "Push a workbook to the organization's connected Git repository.",
                                 sku=_SKU),
    "workbooks.list_comments": tool(T.READ, "Comments on a workbook's cells.", sku=_SKU),
    "workbooks.create_comment": tool(T.INTERNAL, "Comment on a workbook cell (others see it).", sku=_SKU),
    "workbooks.update_comment": tool(T.INTERNAL, "Edit or resolve a workbook comment.", sku=_SKU),
    "workbooks.delete_comment": hidden(_DELETE),
    "workbooks.list_workbook_templates": tool(T.READ, "Workbooks to start from (budget, 13-week cash flow, profit and loss, invoice "
                                              "tracker, sales pipeline, timesheet, project tracker, inventory); create one by passing "
                                              "its key as template.", sku=_SKU),
}

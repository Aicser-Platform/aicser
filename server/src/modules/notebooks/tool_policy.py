"""Which notebook routes tools may call.

Reading, editing and running a notebook are covered by the hand-written read_notebook,
edit_notebook and run_notebook tools (with preview and undo), so those routes stay hidden.
Certification is decided by a certifier in Aicser; deleting stays with a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_DELETE = "Deleting is done by a person in Notebooks."
_SKU = "analyze"

ROUTES = {
    "notebooks.list_notebooks": tool(T.READ, "Notebooks in the current project: the person's own and the ones shared "
                                     "with them.", sku=_SKU),
    "notebooks.get_notebook": hidden("Covered by the read_notebook tool."),
    "notebooks.update_notebook": hidden("Covered by the edit_notebook tool."),
    "notebooks.create_notebook": tool(T.WORKSPACE, "Create an empty notebook (Python and SQL cells) for the person.",
                                      sku=_SKU, core=True),
    "notebooks.import_notebook": tool(T.WORKSPACE, "Create a notebook from a Jupyter .ipynb document.", sku=_SKU),
    "notebooks.duplicate_notebook": tool(T.WORKSPACE, "Make the person's own copy of a notebook.", sku=_SKU),
    "notebooks.export_notebook": tool(T.READ, "A notebook as a Jupyter .ipynb document (without outputs).", sku=_SKU),
    "notebooks.delete_notebook": hidden(_DELETE),
    "notebooks.restore_notebook": tool(T.INTERNAL, "Undo a notebook's deletion.", sku=_SKU),
    "notebooks.list_versions": tool(T.READ, "A notebook's saved history, newest first.", sku=_SKU),
    "notebooks.get_version": tool(T.READ, "A notebook as it was at one saved point.", sku=_SKU),
    "notebooks.restore_version": tool(T.INTERNAL, "Put a notebook back to a saved point (the current state is kept "
                                      "in its history).", sku=_SKU),
    "notebooks.get_settings": tool(T.READ, "A notebook's settings: runtime, parameters, sharing and certification.",
                                   sku=_SKU),
    "notebooks.put_settings": tool(T.INTERNAL, "Change a notebook's settings (runtime, parameters).", sku=_SKU),
    "notebooks.preview_parameters": tool(T.READ, "See how a notebook's cells read with given parameter values.",
                                         sku=_SKU),
    "notebooks.lint_secrets": tool(T.READ, "Find passwords, keys or tokens pasted into a notebook's cells.", sku=_SKU),
    "notebooks.get_audit": tool(T.READ, "Who opened, changed, ran or shared a notebook, and when.", sku=_SKU),
    "notebooks.export_audit_csv": hidden("Compliance export done by a person."),
    "notebooks.certification_submit": tool(T.INTERNAL, "Ask for a notebook to be certified (reviewed as trustworthy).",
                                           sku=_SKU),
    "notebooks.certification_approve": hidden("A certifier decides in Aicser."),
    "notebooks.certification_reject": hidden("A certifier decides in Aicser."),
    "notebooks.git_export": tool(T.EXTERNAL, "Push a notebook to the organization's connected Git repository.",
                                 sku=_SKU),
    "notebooks.save_result_as_dataset": tool(T.INTERNAL, "Keep a cell's result (a cleaned table from Python, say) as a "
                                             "dataset for charts, dashboards, alerts and Ask.", sku=_SKU),
    "notebooks.files.list_files": tool(T.READ, "The files kept with a notebook, which its Python reads by name.", sku=_SKU),
    "notebooks.files.add_file": hidden("A file upload from the person's computer."),
    "notebooks.files.get_file": hidden("A file's bytes, for the notebook page."),
    "notebooks.files.remove_file": hidden(_DELETE),
    "notebooks.list_comments": tool(T.READ, "Comments on a notebook's cells.", sku=_SKU),
    "notebooks.create_comment": tool(T.INTERNAL, "Comment on a notebook cell (others see it).", sku=_SKU),
    "notebooks.update_comment": tool(T.INTERNAL, "Edit or resolve a notebook comment.", sku=_SKU),
    "notebooks.delete_comment": hidden(_DELETE),
}

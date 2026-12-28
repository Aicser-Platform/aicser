"""Which folder routes tools may call (one folder tree per project for every kind of asset)."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "folders.list_folders": tool(T.READ, "The project's folder tree (every kind of asset can be filed in it).",
                                 sku="kernel"),
    "folders.create_folder": tool(T.INTERNAL, "Create a folder in the project.", sku="kernel"),
    "folders.update_folder": tool(T.INTERNAL, "Rename a folder or move it under another.", sku="kernel"),
    "folders.delete_folder": hidden("Deleting a folder is done by a person."),
    "folders.folder_bin": hidden("Deleted folders, for a person restoring them."),
    "folders.restore_folder": hidden("Restoring a deleted folder is done by a person."),
    "folders.forget_folder": hidden("Deleting a folder for good is done by a person."),
    "folders.file_asset": tool(T.INTERNAL, "Put an asset (chart, dashboard, sheet, notebook, document…) in a folder, "
                               "or take it out.", sku="kernel"),
}

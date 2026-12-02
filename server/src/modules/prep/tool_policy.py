"""Which data-preparation (Prepare) routes agents, MCP clients and the CLI may call.

Listing, previewing, drafting and editing recipes are covered by the governed tools
(list_recipes, suggest_cleaning, preview_cleaning, draft_recipe, update_recipe), so those
routes stay hidden and the model sees one tool per job. Publishing and filling clean copies
change what everyone reads, so they wait for the person's approval.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_COVERED = "Covered by the governed {} tool."

ROUTES = {
    "prep.list_steps": tool(T.READ, "Every cleaning step a recipe can use (set types, trim, dedupe, map values, "
                            "split, join…) with its options.", sku="analyze"),
    "prep.preview": hidden(_COVERED.format("preview_cleaning")),
    "prep.profile": tool(T.READ, "Profile a table's columns: types, nulls, distinct values, patterns and outliers.",
                         sku="analyze"),
    "prep.detect": hidden(_COVERED.format("suggest_cleaning")),
    "prep.readiness": tool(T.READ, "Whether a new upload or sheet needs tidying before analysis, with the steps "
                           "that would do it.", sku="analyze"),
    "prep.failures": tool(T.READ, "Rows a recipe step couldn't convert (bad dates, numbers stored as text…).",
                          sku="analyze"),
    "prep.check_formula": tool(T.READ, "Check a calculated-column formula against a table's columns before using it.",
                               sku="analyze"),
    "prep.date_pattern": tool(T.READ, "Detect the date format of sample values (e.g. 31/12/2024 → %d/%m/%Y).",
                              sku="analyze"),
    "prep.list_recipes": hidden(_COVERED.format("list_recipes")),
    "prep.create_recipe": hidden(_COVERED.format("draft_recipe")),
    "prep.get_recipe": tool(T.READ, "One recipe with its steps, status, version and the table it cleans.",
                            sku="analyze"),
    "prep.update_recipe": hidden(_COVERED.format("update_recipe")),
    "prep.delete_recipe": hidden("Deleting a recipe is done by a person in Prepare."),
    "prep.recipe_impact": tool(T.READ, "Before publishing a recipe: which columns it drops or retypes, and the "
                               "charts, metrics and pipelines that use them.", sku="analyze"),
    "prep.publish_recipe": tool(T.INTERNAL, "Publish a draft recipe so everyone reads the cleaned table. Check its "
                                "impact first.", sku="analyze"),
    "prep.list_versions": tool(T.READ, "A recipe's published versions, newest first.", sku="analyze"),
    "prep.restore_version": tool(T.INTERNAL, "Make an earlier version of a recipe the current one.", sku="analyze"),
    "prep.save_as_table": tool(T.INTERNAL, "Save a recipe's cleaned output as a table in the project's clean copy.",
                               sku="analyze"),
    "prep.source_overview": tool(T.READ, "Every table of a data source with its recipe and whether its clean copy is "
                                 "up to date.", sku="analyze"),
    "prep.save_all": tool(T.INTERNAL, "Refresh a source's clean copy from all its published recipes.", sku="analyze"),
    "prep.clean_copies": tool(T.READ, "The project's clean copies, each with the source it was prepared from.",
                              sku="analyze"),
}

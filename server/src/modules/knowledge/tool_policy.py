"""Which knowledge (document library) routes tools may call.

Searching passages is the hand-written search_documents tool; uploads come from the browser;
deleting stays with a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

_DELETE = "Deleting is done by a person in Knowledge."
_SKU = "ask"

ROUTES = {
    "knowledge.search_knowledge_base": hidden("Covered by the search_documents tool."),
    "knowledge.create_knowledge_base": hidden("Creates a library from uploaded files in the browser."),
    "knowledge.upload_knowledge_document": hidden("File upload for the browser."),
    "knowledge.download_knowledge_document": hidden("A file download for the browser."),
    "knowledge.list_knowledge_documents": tool(T.READ, "Documents in the knowledge libraries the person can open, "
                                               "with their status.", sku=_SKU),
    "knowledge.get_knowledge_document": tool(T.READ, "One knowledge document: its metadata, status and passages "
                                             "count.", sku=_SKU),
    "knowledge.update_knowledge_document": tool(T.INTERNAL, "Rename a knowledge document or change its metadata.",
                                                sku=_SKU),
    "knowledge.delete_knowledge_document": hidden(_DELETE),
    "knowledge.retry_knowledge_document_ingestion": tool(T.INTERNAL, "Retry reading a document that failed or got "
                                                         "stuck.", sku=_SKU),
    "knowledge.reindex_knowledge_base": tool(T.INTERNAL, "Re-read every document of a library (after changing how "
                                             "it is split or embedded).", sku=_SKU),
    "knowledge.knowledge_retrieval_health": hidden("Health probe for monitoring."),
    "knowledge.list_libraries": tool(T.READ, "Document libraries the person can open.", sku=_SKU),
    "knowledge.get_library": tool(T.READ, "One document library: its documents, settings and who can use it.",
                                  sku=_SKU),
    "knowledge.create_library": tool(T.INTERNAL, "Create a document library.", sku=_SKU),
    "knowledge.update_library": tool(T.INTERNAL, "Rename a document library or change its settings.", sku=_SKU),
    "knowledge.delete_library": hidden(_DELETE),
    "knowledge.backfill_legacy_libraries": hidden("One-time maintenance helper."),
    "knowledge.preview_extraction": tool(T.READ, "Extract chosen fields from a few documents of a library, to check "
                                         "the instructions before running on all.", sku=_SKU),
    "knowledge.save_extraction": tool(T.INTERNAL, "Extract the fields from every document of a library and keep the "
                                      "table as a dataset.", sku=_SKU),
}

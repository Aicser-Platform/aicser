"""Which business-domain routes (Sales, Finance… and the shared Core model) tools may call.

Domains organise the semantic layer; changing them reshapes what every answer can use, so
edits wait for the person's approval and deleting stays with a person.
"""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "semantic_domains.list_domains": hidden("Covered by the governed list_domains tool."),
    "semantic_domains.create_domain": tool(T.INTERNAL, "Create a business domain (e.g. Finance) to group data "
                                           "sources and their metrics.", sku="govern"),
    "semantic_domains.update_domain": tool(T.INTERNAL, "Rename or describe a business domain.", sku="govern"),
    "semantic_domains.delete_domain": hidden("Deleting a domain is done by a person in the Semantic layer."),
    "semantic_domains.add_source": tool(T.INTERNAL, "Put a data source in a business domain.", sku="govern"),
    "semantic_domains.remove_source": tool(T.INTERNAL, "Take a data source out of a business domain.", sku="govern"),
    "semantic_domains.get_calendar": tool(T.READ, "The organization calendar every time dimension uses (fiscal year "
                                          "start, week start, holidays).", sku="govern"),
    "semantic_domains.set_calendar": hidden("The organization calendar is set by an admin in the Semantic layer."),
    "semantic_domains.list_core_dimensions": tool(T.READ, "The shared Core dimensions (customer, product, date…) as "
                                                  "seen from one connection, and whether each can be used there.",
                                                  sku="govern"),
}

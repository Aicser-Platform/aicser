"""Governance overview."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "governance.overview": tool(T.READ, "Governance at a glance: certified metrics, labelled columns, row and column "
                                "policies, open incidents and approvals.", sku="govern"),
    "governance.access_review": hidden("An admin reviews who has access in Settings; it lists people and outside links."),
    "governance.complete_access_review": hidden("Signing off an access review is a person's attestation, made in Settings."),
}

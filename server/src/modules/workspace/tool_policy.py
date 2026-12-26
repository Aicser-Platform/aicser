"""Which Drive routes tools may call."""

from src.core.route_catalog import hidden, tool
from src.core.tool_registry import ToolTier as T

ROUTES = {
    "workspace.sync_tree": hidden("The Drive as a folder tree for Aicser Desktop's file-manager view."),
    "workspace.sync_roots": hidden("The Drive's places, rules and storage for Aicser Desktop."),
    "workspace.sync_policy": hidden("The organization's rule for the Drive on computers, for Aicser Desktop."),
    "workspace.get_drive_rules": hidden("The organization's Drive rules, for its settings page."),
    "workspace.put_drive_rules": hidden("Changing the Drive rules is an admin's decision."),
    "workspace.list_files": tool(
        T.READ,
        "Find the person's files of every kind (docs, slides, sheets, notebooks, saved queries, charts, dashboards, "
        "apps, recipes, pipelines, alerts, models, decisions) by name, kind, folder or recency; each comes with the "
        "link that opens it.",
        sku="kernel",
        core=True,
    ),
    "workspace.list_automations": tool(
        T.READ,
        "Everything that runs on its own (agent schedules, briefings, alerts, app automations, pipelines, scheduled "
        "notebooks and sheets, syncs, model retraining, scheduled decisions): when each runs, whether it is on, how "
        "it last went, and the link that edits it.",
        sku="kernel",
    ),
    "workspace.run_history": tool(
        T.READ,
        "Recent runs of everything that runs on its own, newest first: what ran, whether it worked or failed and "
        "why, with the link to each. Filter by days, kind or status (ok, failed, running).",
        sku="kernel",
    ),
    "workspace.switch_automation": tool(T.INTERNAL, "Switch one automation on or off.", sku="kernel"),
    "workspace.preview_schedule": tool(
        T.READ,
        "Before setting a schedule: its next run times, runs per month, the compute that takes and whether the plan "
        "allows it. Rule: every minutes|hours|day|month|cron|once, with interval, between, days (Monday=0), times, "
        "month_days (-1 = last day), cron and tz.",
        sku="kernel",
    ),
    "workspace.run_usage": tool(
        T.READ,
        "This month's run minutes by kind (pipelines, notebooks, sheets, quality tests), active schedules, runs going "
        "now, the plan's run limits and budget, and the month-end projection.",
        sku="kernel",
    ),
    "workspace.set_run_budget": hidden("An admin sets the organization's run budget; it changes what runs and what's billed."),
    "workspace.export_workspace": hidden("A person exports their workspace from Drive; it can be large."),
}

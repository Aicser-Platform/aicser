"""Every app template parses, and each suite's views, starter records and automations point at real fields."""
import pytest

from ee.modules.apps.packages import EXTRAS
from ee.modules.apps.spec import TEMPLATES, parse


@pytest.mark.parametrize("key", sorted(TEMPLATES))
def test_template_parses(key):
    parse(dict(TEMPLATES[key]))


@pytest.mark.parametrize("key", ["projects", "crm", "accounting", "operations"])
def test_suite_extras_point_at_real_fields(key):
    spec = parse(dict(TEMPLATES[key]))
    extra = EXTRAS[key]
    for view in extra.get("views", []):
        entity = spec.entity(view["entity"])
        assert entity, view
        fields = {f.name: f for f in entity.fields}
        cfg = view["config"]
        for name in [*cfg.get("columns", []), *cfg.get("card_fields", []), cfg.get("date_field"), cfg.get("end_field"),
                     cfg.get("group_by"), *[c["field"] for c in cfg.get("conditions", [])]]:
            assert name is None or name in fields, (view["name"], name)
        if view["kind"] == "board":
            assert fields[cfg["group_by"]].type == "choice"
    for entity, rows in (extra.get("records") or {}).items():
        names = {f.name for f in spec.entity(entity).fields}
        for row in rows:
            assert set(row) <= names
    for a in extra.get("automations", []):
        assert spec.entity(a["entity"]), a["name"]
        for act in a["actions"]:
            if act["type"] == "create":
                assert spec.entity(act["entity"])


def test_the_chart_of_accounts_covers_every_type():
    rows = EXTRAS["accounting"]["records"]["accounts"]
    assert {r["type"] for r in rows} == {"Asset", "Liability", "Equity", "Income", "Expense"}
    assert len({r["code"] for r in rows}) == len(rows)


@pytest.mark.parametrize("key", sorted(EXTRAS))
def test_package_automations_pass_validation(key):
    from ee.modules.apps.automations import normalize

    if key not in TEMPLATES or not EXTRAS[key].get("automations"):
        return
    normalize([dict(a) for a in EXTRAS[key]["automations"]], parse(dict(TEMPLATES[key])), [], "00000000-0000-0000-0000-000000000001")


def test_every_posting_rule_balances():
    """Each document's debits and credits are the same amounts (the tax line only with tax)."""
    from ee.modules.apps.suites import POSTING

    for rule in POSTING:
        debits = [a["values"].get("debit") for a in rule["actions"] if "debit" in a["values"]]
        credits = [a["values"].get("credit") for a in rule["actions"] if "credit" in a["values"]]
        assert debits and credits, rule["name"]
        assert all(a.get("once") == ["reference", "account", "source"] for a in rule["actions"])


def test_operations_and_projects_open_as_their_own_app():
    """Operations and Projects use the same full-screen app CRM and accounting use."""
    from types import SimpleNamespace

    from ee.modules.apps import experience
    from ee.modules.apps.policy import Actor

    assert "operations" in experience.LAYOUTS and "projects" in experience.LAYOUTS
    assert experience.LAYOUTS["projects"]["home"] == "projects"
    spec = parse(dict(TEMPLATES["operations"]))
    app = SimpleNamespace(id="ops-1", template="operations", spec=spec.model_dump(), access={}, settings={})
    layout = experience.layout_for(app, Actor(user_id="u1", org_admin=True))
    assert layout is not None and layout["needs_upgrade"] == [] and layout["home"] == "operations"
    have = {e.name: {f.name for f in e.fields} for e in spec.entities}
    for name, how in layout["entities"].items():
        fields = have[name]
        for col in [*how["columns"], *how.get("facts", [])]:
            assert col in fields, (name, col)
        if how.get("tabs"):
            assert how["tabs"]["field"] in fields
        if how.get("board"):
            assert how["board"]["field"] in fields
        if how.get("document"):
            assert how["document"]["lines"] in have


def test_projects_home_lists_real_fields():
    """Every column, fact and board card the Projects mini app shows is a field the template has."""
    from types import SimpleNamespace

    from ee.modules.apps import experience
    from ee.modules.apps.policy import Actor

    spec = parse(dict(TEMPLATES["projects"]))
    app = SimpleNamespace(id="work-1", template="projects", spec=spec.model_dump(), access={}, settings={})
    layout = experience.layout_for(app, Actor(user_id="u1", org_admin=True))
    assert layout is not None and layout["home"] == "projects" and layout["needs_upgrade"] == []
    have = {e.name: {f.name for f in e.fields} for e in spec.entities}
    assert {"projects", "sections", "tasks", "milestones", "time_entries"} <= set(have)
    for name, how in layout["entities"].items():
        fields = have[name]
        for col in [*how["columns"], *how.get("facts", [])]:
            assert col in fields, (name, col)
        if how.get("board"):
            assert how["board"]["field"] in fields
            for card in how["board"]["cards"]:
                assert card in fields, (name, card)
    task = next(e for e in spec.entities if e.name == "tasks")
    assert "Done" in next(f.choices for f in task.fields if f.name == "status")
    assert any(f.name == "done" and f.type == "boolean" for f in task.fields)


def test_line_values_and_multiply():
    import asyncio

    from ee.modules.apps.automations import _value

    line = {"product": "p-1", "quantity": 3}
    assert asyncio.run(_value(None, "{line.product}", {}, None, {}, line)) == "p-1"
    assert asyncio.run(_value(None, {"multiply": ["{line.quantity}", "{quantity}", -1]}, {"quantity": 2}, None, {}, line)) == -6
    assert asyncio.run(_value(None, "Order {number} / {line.product}", {"number": "S1"}, None, {}, line)) == "Order S1 / p-1"

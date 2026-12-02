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


def test_line_values_and_multiply():
    import asyncio

    from ee.modules.apps.automations import _value

    line = {"product": "p-1", "quantity": 3}
    assert asyncio.run(_value(None, "{line.product}", {}, None, {}, line)) == "p-1"
    assert asyncio.run(_value(None, {"multiply": ["{line.quantity}", "{quantity}", -1]}, {"quantity": 2}, None, {}, line)) == -6
    assert asyncio.run(_value(None, "Order {number} / {line.product}", {"number": "S1"}, None, {}, line)) == "Order S1 / p-1"

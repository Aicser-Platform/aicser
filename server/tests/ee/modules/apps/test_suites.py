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

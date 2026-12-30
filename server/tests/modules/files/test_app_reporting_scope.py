"""An app's reporting views are read by everyone it's shared with through one role: they show only
what the app lets everyone see (live finding: they showed hidden fields and per-person records)."""

from src.modules.apps import access
from src.modules.apps.spec import parse

SPEC = parse({"name": "HR", "entities": [
    {"name": "staff", "fields": [{"name": "full_name", "type": "text"}, {"name": "salary", "type": "number"}]},
    {"name": "reviews", "fields": [{"name": "notes", "type": "text"}]},
]})


def _views(rules):
    return [s for s in access.view_statements("app_x", SPEC, False, rules) if s.startswith("CREATE VIEW \"app_x_r\"")
            or s.startswith("CREATE VIEW app_x_r")]


def test_hidden_fields_and_limited_records_stay_out_of_reporting():
    rules = {"hidden_fields": {"staff": ["salary"]}, "rules": {"reviews": {"read": "own"}}}
    assert access.reporting_scope(SPEC, rules) == {"staff": ["full_name"]}
    views = _views(rules)
    assert len(views) == 1 and "full_name" in views[0] and "salary" not in views[0]


def test_an_open_app_reports_everything_and_a_closed_one_cannot_be_shared_with_a_project():
    assert access.reporting_scope(SPEC, {}) == {"staff": ["full_name", "salary"], "reviews": ["notes"]}
    assert len(_views(None)) == 2
    assert access.publish_problem({"default_role": "viewer"}) is None
    assert "limited to some people" in access.publish_problem({})  # closed until someone opens it (policy.py)
    assert "limited to some people" in access.publish_problem({"default_role": "none"})

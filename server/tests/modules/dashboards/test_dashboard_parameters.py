"""Dashboard parameters: typed values every widget's SQL shares, checked before they reach SQL."""

from types import SimpleNamespace

from src.modules.dashboards import parameters as P
from src.modules.dashboards.operations import parameters_payload, with_parameters

CONFIG = {"parameters": [
    {"id": "regions", "label": "Regions", "type": "text", "multi": True, "options": ["North", "South", "O'Hare"],
     "default": ["North"]},
    {"id": "top_n", "type": "number", "default": 10, "min": 1, "max": 100},
    {"id": "since", "type": "date", "default": "2026-01-01"},
    {"id": "search", "type": "text"},
]}


def test_read_and_coerce():
    params = {p["id"]: p for p in P.read(CONFIG)}
    assert params["regions"]["default"] == ["North"] and params["top_n"]["default"] == [10]
    assert P.coerce(params["regions"], ["South", "East", "South"]) == ["South"]  # outside choices, repeats dropped
    assert P.coerce(params["top_n"], "500") == [] and P.coerce(params["top_n"], "25") == [25]
    assert P.coerce(params["since"], "2026-02-03T10:00") == ["2026-02-03"] and P.coerce(params["since"], "x") == []
    assert P.coerce(params["search"], ["a\\b"]) == []  # a backslash escapes in some dialects
    assert P.coerce(params["search"], ["one", "two"]) == ["one"]  # single-valued


def test_fill_marks_and_optional_parts():
    values, _ = P.values_for(CONFIG, {"regions": ["South", "O'Hare"], "top_n": 5})
    sql = ("SELECT region, SUM(v) AS s FROM t WHERE created >= {{since}} [[AND region IN ({{regions}})]] "
           "[[AND name = {{search}}]] GROUP BY region ORDER BY s DESC LIMIT {{top_n}}")
    out = P.fill(sql, values)
    assert "region IN ('South', 'O''Hare')" in out and "created >= '2026-01-01'" in out
    assert "name =" not in out and out.endswith("LIMIT 5")
    assert P.fill("SELECT {{nope}}", values) is None
    assert P.fill("SELECT 1 WHERE {{c: t.city}}", {"c": []}) == "SELECT 1 WHERE 1=1"
    assert P.fill("SELECT 1 WHERE {{c: t.city}}", {"c": ["A"]}) == "SELECT 1 WHERE (t.city IN ('A'))"


def test_anonymous_viewers_only_pick_offered_choices():
    values, _ = P.values_for(CONFIG, {"search": "anything", "regions": ["South"]}, fixed_only=True)
    assert values["search"] == [] and values["regions"] == ["South"]


def test_widget_sql_uses_filter_sql_only_while_it_matches():
    marked = "SELECT * FROM t WHERE region IN ({{regions}})"
    opts = {"filter_sql": marked, "sample_sql": "SELECT * FROM t WHERE region IN ('North')"}
    assert P.sql_for(opts, CONFIG, {"regions": ["South"]}) == "SELECT * FROM t WHERE region IN ('South')"
    stale = {**opts, "sample_sql": "SELECT * FROM t"}  # edited elsewhere since: marks are old
    assert P.sql_for(stale, CONFIG, {"regions": ["South"]}) is None
    typed = {"sample_sql": marked}
    assert P.sql_for(typed, CONFIG) == "SELECT * FROM t WHERE region IN ('North')"


def test_desktop_filters_fill_by_the_same_rules():
    config = {"sql_filters": [{"id": "year", "type": "period", "options": [2025, 2026], "default": 2026},
                              {"id": "city", "type": "choice", "options": ["A", "B"]}]}
    opts = {"filter_sql": "SELECT * FROM t WHERE y = {{year}} AND {{city: c}}",
            "sample_sql": "SELECT * FROM t WHERE y = 2026 AND 1=1"}
    assert P.sql_for(opts, config, {"city": ["B"], "year": 2025}) == "SELECT * FROM t WHERE y = 2025 AND (c IN ('B'))"


def test_with_parameters_and_payload():
    chart = SimpleNamespace(chart_options={"sample_sql": "SELECT {{top_n}} AS n"}, chart_query={})
    assert with_parameters(chart, CONFIG, {"top_n": 7}).chart_options["sample_sql"] == "SELECT 7 AS n"
    assert chart.chart_options["sample_sql"] == "SELECT {{top_n}} AS n"  # the saved chart is untouched
    plain = SimpleNamespace(chart_options={"sample_sql": "SELECT 1"})
    assert with_parameters(plain, CONFIG, {"top_n": 7}) is plain
    cfg = {"parameters": [{"id": "r", "options_sql": {"data_source_id": "d", "sql": "SELECT 1"}}]}
    assert parameters_payload(cfg) == [{"id": "r", "label": "r", "type": "text", "multi": False, "default": [],
                                        "options_from_data": True}]


def test_validate_config():
    assert P.validate_config(CONFIG) == []
    bad = {"parameters": [{"id": "a b"}, {"id": "x"}, {"id": "x"},
                          {"id": "r", "options": ["A"], "default": "Z"}]}
    problems = " ".join(P.validate_config(bad))
    assert "can't be a parameter name" in problems and "unique: x" in problems and "allowed values" in problems


def test_a_render_view_is_signed_into_the_token():
    from datetime import datetime, timedelta, timezone

    from src.modules.dashboards.router import _signed_view_state
    from src.modules.embed.service import _build_payload, sign_embed_token

    view = {"parameters": {"regions": ["South"]}, "page_id": "p2"}
    payload = _build_payload(token_id="t", user_id="u", org_id="o", scopes=["dashboard:view"], resource_id="d",
                             allowed_domains=[], expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
                             view_state=view)
    assert _signed_view_state(sign_embed_token(payload)) == view
    assert _signed_view_state("not-a-token") is None


def test_a_condition_on_a_removed_filter_lets_every_row_through():
    assert P.fill("SELECT 1 WHERE {{gone: t.city}}", {}) == "SELECT 1 WHERE 1=1"
    assert P.fill("SELECT {{gone}}", {}) is None

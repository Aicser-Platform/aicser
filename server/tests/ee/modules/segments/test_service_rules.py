"""Segmentation requests are checked before any data is read, and the Prepare step is a runtime step."""

import pytest

from src.modules.prep.engine.steps import RUNTIME_KINDS, parse_step
from src.modules.segments import service as S


def _body(**kw):
    return {"data_source_id": "x", "table": "orders", "key_column": "customer_id", "config": {}, "segments": [], **kw}


def test_unknown_method_is_refused():
    with pytest.raises(S.SegmentError):
        S._clean(_body(method="astrology"))


def test_rfm_needs_a_date():
    with pytest.raises(S.SegmentError):
        S._clean(_body(method="rfm"))
    assert S._clean(_body(method="rfm", config={"date": "order_date"}))["method"] == "rfm"


def test_rules_get_keys_names_and_known_colours():
    out = S._clean(_body(method="rules", segments=[{"conditions": [{"column": "orders", "op": "gt", "value": 3}], "color": "neon"}]))
    seg = out["segments"][0]
    assert seg["key"] == "s1" and seg["name"] == "Segment 1" and seg["color"] in S.COLORS and seg["match"] == "all"


def test_rules_refuse_unknown_conditions_and_unsafe_columns():
    with pytest.raises(S.SegmentError):
        S._clean(_body(method="rules", segments=[{"conditions": [{"column": "orders", "op": "sounds_like"}]}]))
    with pytest.raises(Exception):
        S._clean(_body(method="rules", segments=[{"conditions": [{"column": 'x"; drop table t; --', "op": "eq"}]}]))


def test_default_names_read_like_the_table():
    assert S._default_name("rfm", "public.online_orders") == "Online orders: RFM"
    assert S._default_name("ml", "customers") == "Customers: groups"


def test_prepare_segment_step_runs_in_python():
    step = parse_step({"segment": {"segmentation_id": "abc", "key": "customer_id"}})
    assert step.kind == "segment" and step.kind in RUNTIME_KINDS
    with pytest.raises(Exception):
        parse_step({"segment": {"segmentation_id": "abc", "key": ""}})

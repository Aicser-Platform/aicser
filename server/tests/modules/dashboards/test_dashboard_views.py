"""Saved views keep only values the dashboard checks again when it runs."""

from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi import HTTPException

from src.modules.dashboards import views


def test_clean_state_keeps_values_only():
    state = views.clean_state({
        "parameters": {"regions": ["North", 2, True, {"x": 1}], "bad name": [1], "top_n": 5},
        "filters": [{"field": "city", "operator": "in", "value": ["A"], "extra": "drop"}, {"field": 1}, "x"],
        "page_id": "p1",
        "theme": "dark",
    })
    assert state == {
        "parameters": {"regions": ["North", 2], "top_n": [5]},
        "filters": [{"field": "city", "operator": "in", "value": ["A"]}],
        "page_id": "p1",
    }
    assert views.clean_state(None) == {}
    with pytest.raises(HTTPException):
        views.clean_state({"filters": [{"field": "f", "operator": "in", "value": ["x" * 1000] * 30}]})


def test_serialize_marks_whose_view_it_is():
    me, other = str(uuid4()), str(uuid4())
    row = SimpleNamespace(id=uuid4(), dashboard_id=uuid4(), user_id=other, name="North", state={}, shared=True,
                          is_default=True, created_at=None, updated_at=None)
    out = views.serialize(row, me)
    assert out["mine"] is False and out["is_default"] is False  # someone else's default isn't mine
    assert views.serialize(row, other)["is_default"] is True
    with pytest.raises(HTTPException):
        views._name("   ")

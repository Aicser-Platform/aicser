"""Workbook templates: structure and working formulas, no data (built by the engine, checked in the container)."""

from src.modules.workbooks import templates as T


def test_catalog_lists_every_template_with_a_group():
    keys = [t["key"] for t in T.catalog()]
    assert keys == list(T.TEMPLATES)
    assert all(t["group"] and t["description"] for t in T.catalog())


def test_column_letters():
    assert [T._col(n) for n in (1, 26, 27, 52, 53)] == ["A", "Z", "AA", "AZ", "BA"]

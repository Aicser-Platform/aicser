"""Tables the agent writes into a sheet look finished; formatting it asks for is applied."""

import pytest

T = pytest.importorskip("ee.modules.ai.agent_edit_tools")


def model_with(rows):
    import ironcalc as ic

    m = ic.create("t", "en", "UTC")
    edits = [(r + 1, c + 1, str(v)) for r, row in enumerate(rows) for c, v in enumerate(row)]
    for r, c, v in edits:
        m.set_user_input(0, r, c, v)
    m.evaluate()
    return m, edits


def test_a_written_table_gets_a_header_number_formats_widths_and_a_frozen_header():
    rows = [["Branch", "Loans", "Rate"]] + [[f"Branch {i}", 12000 + i, 0.125] for i in range(20)]
    m, edits = model_with(rows)
    T.finish_table(m, 0, edits, "A1")
    assert m.get_cell_style(0, 1, 1)["font"].get("b") is True
    assert m.get_cell_style(0, 2, 2)["num_fmt"] == "#,##0" and m.get_cell_style(0, 2, 3)["num_fmt"] == "#,##0.00"
    assert m.get_cell_style(0, 2, 1)["num_fmt"] == "general"  # words stay words
    assert m.get_frozen_rows_count(0) == 1 and m.get_column_width(0, 1) > 64


def test_asked_formatting_is_applied_and_bounded():
    m, _ = model_with([["Total", "0.42"]])
    assert T.apply_formats(m, 0, [{"range": "B1", "num_fmt": "0.0%", "bold": True}, {"freeze_rows": 2}]) == 1
    assert m.get_cell_style(0, 1, 2)["num_fmt"] == "0.0%" and m.get_frozen_rows_count(0) == 2
    with pytest.raises(Exception):
        T.apply_formats(m, 0, [{"range": "A1:Z100000", "bold": True}])

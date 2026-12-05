"""A new source never stops to ask for a name: a repeated one gets (2), (3)…"""

from src.modules.data.services.source_names import next_free


def test_a_free_name_is_kept():
    assert next_free("Sales", {"orders"}) == "Sales"


def test_a_taken_name_gets_the_next_number_ignoring_case():
    assert next_free("Sales", {"sales"}) == "Sales (2)"
    assert next_free("sales", {"sales", "sales (2)", "sales (3)"}) == "sales (4)"


def test_a_numbered_name_counts_on_from_its_base():
    assert next_free("Sales (2)", {"sales", "sales (2)"}) == "Sales (3)"

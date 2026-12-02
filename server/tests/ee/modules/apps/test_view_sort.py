"""A view's sort reads the same whichever form it was saved in: pages keep {"field", "desc"}, grids keep "field:dir".
Opening a page view in the grid used to crash it ("split is not a function")."""
from ee.modules.apps.service import _page_sort, sort_text, view_fields


def test_sort_text_reads_both_forms():
    assert sort_text("price:asc") == "price:asc"
    assert sort_text({"field": "starts_at", "desc": False}) == "starts_at:asc"
    assert sort_text({"field": "created_at"}) == "created_at:desc"
    assert sort_text({}) is None and sort_text(None) is None and sort_text("") is None


def test_a_page_keeps_its_own_direction():
    assert _page_sort({"sort": {"field": "starts_at", "desc": False}}) == "starts_at:asc"
    assert _page_sort({"date_field": "published_on"}) == "published_on:desc"


def test_view_fields_name_the_sorted_field_for_either_form():
    assert view_fields({"sort": {"field": "starts_at", "desc": False}}) == ["starts_at"]
    assert view_fields({"sort": "price:desc", "group_by": "status"}) == ["price", "status"]

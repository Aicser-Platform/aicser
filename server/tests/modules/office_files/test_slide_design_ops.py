"""The agent designs slides like a person in the editor: elements, backgrounds, transitions, brand."""

import pytest

from src.core.tool_registry import ToolError
from src.modules.office_files import slides_build as SB
from src.modules.office_files.agent_tools import apply_slide_operations

PNG = "data:image/png;base64,iVBORw0KGgo="


def deck():
    return SB.new_presentation([{"title": "Q3 review", "subtitle": "Board"}, {"title": "Revenue", "bullets": ["Up 12%"]}])


def test_elements_are_placed_restyled_and_removed_by_id():
    body, _, changes = apply_slide_operations(deck(), "Deck", [
        {"op": "add_element", "number": 2, "element": {
            "kind": "shape", "shape": "roundRect", "x": 600, "y": 140, "w": 300, "h": 120, "fill": "#0f766e",
            "text": "+12% vs Q2", "style": {"fontSize": 28, "bold": True, "color": "#ffffff", "align": "center"},
            "shadow": True, "animation": {"effect": "fade", "start": "after"}}},
        {"op": "set_background", "number": 1, "color": "#0b1220"},
        {"op": "set_transition", "number": 2, "effect": "push"},
    ])
    el = body["slides"][1]["elements"][-1]
    assert el["kind"] == "shape" and el["shape"] == "roundRect" and el["fill"] == "#0f766e"
    assert el["style"]["fontSize"] == 28 and el["style"]["color"] == "#ffffff" and el["animation"]["effect"] == "fade"
    assert body["slides"][0]["background"] == "#0b1220" and body["slides"][1]["transition"]["effect"] == "push"
    assert len(changes) == 3
    outline = SB.outline(body)[1]["elements"]
    assert outline[-1]["id"] == el["id"] and outline[-1]["box"] == [600, 140, 300, 120]

    body, _, _ = apply_slide_operations(body, "Deck", [
        {"op": "update_element", "number": 2, "element_id": el["id"], "element": {"x": 560, "fill": "#be123c"}}])
    moved = body["slides"][1]["elements"][-1]
    assert moved["x"] == 560 and moved["fill"] == "#be123c" and moved["text"] == "+12% vs Q2"

    body, _, _ = apply_slide_operations(body, "Deck", [{"op": "delete_element", "number": 2, "element_id": el["id"]}])
    assert all(e["id"] != el["id"] for e in body["slides"][1]["elements"])


def test_what_the_editor_would_refuse_is_refused_or_cleaned():
    with pytest.raises(ToolError):
        apply_slide_operations(deck(), "Deck", [{"op": "add_element", "number": 1, "element": {"kind": "image", "src": "https://x/y.png"}}])
    with pytest.raises(ToolError):
        apply_slide_operations(deck(), "Deck", [{"op": "update_element", "number": 1, "element_id": "nope", "element": {}}])
    body, _, _ = apply_slide_operations(deck(), "Deck", [
        {"op": "add_element", "number": 1, "element": {"kind": "shape", "shape": "spaceship", "fill": "red", "x": 99999}},
        {"op": "add_element", "number": 1, "element": {"kind": "image", "src": PNG, "x": 40, "y": 40, "w": 120, "h": 40}},
    ])
    shape, image = body["slides"][0]["elements"][-2:]
    assert shape["shape"] == "rect" and shape["fill"] is None and shape["x"] == 2 * SB.SLIDE_W
    assert image["src"] == PNG


def test_brand_theme_needs_a_brand_and_is_saved_in_the_file():
    with pytest.raises(ToolError):
        apply_slide_operations(deck(), "Deck", [{"op": "set_theme", "theme": "brand"}])
    brand = {"name": "Acme", "background": "#ffffff", "title": "#0f766e", "text": "#1f2937", "accent": "#f59e0b",
             "headingFont": "Inter", "bodyFont": "Inter", "logo": PNG}
    body, _, _ = apply_slide_operations(deck(), "Deck", [{"op": "set_theme", "theme": "brand"}], brand)
    assert body["themeId"] == "brand" and body["brand"] == brand


def test_a_deck_is_numbered_and_the_footer_can_be_set_or_turned_off():
    body = deck()
    assert body["footer"]["slideNumbers"] is True and body["footer"]["skipTitle"] is True
    one = SB.new_presentation([{"title": "Only"}])
    assert "footer" not in one
    named = SB.new_presentation(
        [{"title": "A"}, {"title": "B"}], brand={"name": "Acme", "background": "#fff"})
    assert named["footer"]["text"] == "Acme"
    off = SB.new_presentation([{"title": "A"}, {"title": "B"}], footer={"slideNumbers": False})
    assert off["footer"]["slideNumbers"] is False

    body, _, changes = apply_slide_operations(body, "Deck", [
        {"op": "set_footer", "text": "Board pack", "date": True}])
    assert body["footer"]["text"] == "Board pack" and body["footer"]["date"] is True
    assert changes == ["Header and footer"]


def test_footage_is_a_drive_file_and_a_remote_address_is_refused():
    fid = "11111111-1111-1111-1111-111111111111"
    body, _, _ = apply_slide_operations(deck(), "Deck", [{"op": "add_footage", "number": 2, "file_id": fid}])
    clip = body["slides"][1]["elements"][-1]
    assert clip["kind"] == "video" and clip["fileId"] == fid and clip["w"] == 864
    assert SB.outline(body)[1]["elements"][-1]["fileId"] == fid
    with pytest.raises(ToolError):
        apply_slide_operations(deck(), "Deck", [{"op": "add_footage", "number": 1, "file_id": "https://cdn.example/clip.mp4"}])
    with pytest.raises(ToolError):
        apply_slide_operations(deck(), "Deck", [{"op": "add_element", "number": 1, "element": {"kind": "video", "src": "data:video/mp4;base64,AAAA"}}])


def test_a_long_document_gets_a_header_and_page_numbers():
    from src.modules.office_files.agent_tools import formal_page

    short = formal_page("A note.", "Note", None)
    assert short.get("pageNumbers", "none") == "none"
    long = formal_page("[[title: Q3]]\n\n# One\n\n# Two\n\n# Three\n", "Q3", None)
    assert long["pageNumbers"] == "footer" and long["pageNumberStyle"] == "pageOf" and long["differentFirstPage"] is True
    given = formal_page("[[title: Q3]]\n\n# One\n\n# Two\n\n# Three\n", "Q3", {"pageNumbers": "none"})
    assert given["pageNumbers"] == "none"


def test_the_change_list_names_each_change_once():
    from src.modules.office_files.agent_tools import _tidy_changes

    assert _tidy_changes(["Changed slide 1", "Changed an element on slide 1", "Changed an element on slide 1"]) == ["Changed slide 1"]
    assert _tidy_changes(["Changed an element on slide 2"] * 3 + ["Wrote speaker notes for slide 1"]) == [
        "Changed 3 elements on slide 2", "Wrote speaker notes for slide 1"]

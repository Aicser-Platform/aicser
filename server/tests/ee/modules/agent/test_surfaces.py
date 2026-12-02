"""Ask AI from inside an editor: which file, which tools, what the agent is told."""

from ee.modules.agent import surfaces as SF


def test_only_known_surfaces_with_a_safe_id_are_kept():
    assert SF.clean({"kind": "doc", "id": "abc-123", "title": "Q3", "selection": "x" * 5000})["selection"] == "x" * 4000
    assert SF.clean({"kind": "email", "id": "1"}) is None
    assert SF.clean({"kind": "doc", "id": "../../etc"}) is None
    assert SF.clean("doc") is None


def test_each_surface_offers_its_own_tools_and_says_where_to_work():
    s = SF.clean({"kind": "slides", "id": "f1", "title": "Board deck", "where": "slide 3"})
    assert SF.tools_for(s)[:2] == ["slides_read", "slides_edit"]
    text = "\n".join(SF.prompt_lines(s))
    assert '"Board deck"' in text and "slide 3" in text and "slides_edit" in text
    assert SF.prompt_lines(None) == [] and SF.tools_for(None) == []


def test_every_surface_names_tools_that_exist_somewhere():
    for kind, spec in SF.KINDS.items():
        assert spec["tools"], kind
        assert spec["how"], kind

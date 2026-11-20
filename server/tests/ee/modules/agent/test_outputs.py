"""What a task shows as a card for each tool call."""

from ee.modules.agent.workspace import output_of


def test_an_edit_is_a_change_with_its_summary_and_undo_not_a_file():
    out = output_of("docs_edit", {"file_id": "f1"}, {"url": "/docs/f1", "changes": ["Added a section"], "undo": {"handler": "x", "args": {}}})
    assert out["kind"] == "change" and out["summary"] == "Added a section" and out["href"] == "/docs/f1"


def test_reading_a_file_is_not_a_card_but_a_made_file_is():
    assert output_of("docs_read", {}, {"url": "/docs/f1", "markdown": "…"}) is None
    assert output_of("export_document", {}, {"download_url": "/x.pdf", "filename": "Q3.pdf"})["kind"] == "file"

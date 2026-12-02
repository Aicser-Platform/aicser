"""What a task shows as a card for each tool call."""

from ee.modules.agent.workspace import output_of


def test_an_edit_is_a_change_with_its_summary_and_undo_not_a_file():
    out = output_of("docs_edit", {"file_id": "f1"}, {"url": "/docs/f1", "changes": ["Added a section"], "undo": {"handler": "x", "args": {}}})
    assert out["kind"] == "change" and out["summary"] == "Added a section" and out["href"] == "/docs/f1"


def test_reading_a_file_is_not_a_card_but_a_made_file_is():
    assert output_of("docs_read", {}, {"url": "/docs/f1", "markdown": "…"}) is None
    assert output_of("export_document", {}, {"download_url": "/x.pdf", "filename": "Q3.pdf"})["kind"] == "file"


def test_work_made_in_aicser_opens_in_its_editor_and_only_files_download():
    from src.modules.agent.workspace import output_of

    doc = output_of("docs_create", {"title": "Guide"}, {"url": "/docs/45ea", "title": "Sales Guide"})
    assert doc == {"kind": "doc", "title": "Sales Guide", "href": "/docs/45ea", "tool": "docs_create"}
    assert output_of("slides_create", {}, {"url": "/slides/9"})["kind"] == "slides"
    assert output_of("export_report", {}, {"download_url": "/api/exports/1", "filename": "r.pdf", "format": "pdf"})["kind"] == "file"
    assert output_of("web_page", {}, {"url": "https://example.com/x"})["kind"] == "file"


def test_a_scheduled_task_and_a_new_app_get_cards_with_their_ids():
    sched = output_of("create_schedule", {"goal": "x"}, {"schedule": {"id": "s-1", "name": "Monday revenue check"}})
    assert sched == {"kind": "automation", "title": "Monday revenue check", "href": "/agent?tab=schedules",
                     "id": "s-1", "tool": "create_schedule"}
    app = output_of("apps__create_app", {}, {"id": "a-1", "name": "Complaints", "spec": {"entities": []}})
    assert app["kind"] == "app" and app["href"] == "/apps?app=a-1" and app["id"] == "a-1"
    assert output_of("apps__get_app", {}, {"id": "a-1", "name": "Complaints", "spec": {}}) is None  # reading is not making

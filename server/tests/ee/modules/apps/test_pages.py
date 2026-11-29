"""Public pages show only what their author chose, from records that meet the page's conditions."""
import pytest

from ee.modules.apps import pages
from ee.modules.apps.packages import EXTRAS
from ee.modules.apps.records import AppError
from ee.modules.apps.spec import TEMPLATES, parse


def _entity(template, name):
    return parse(dict(TEMPLATES[template])).entity(name)


@pytest.mark.parametrize("template", ["content", "job_board", "events"])
def test_ready_made_pages_are_valid(template):
    for view in EXTRAS[template]["views"]:
        if view["kind"] == "page":
            cfg = pages.check_config(_entity(template, view["entity"]), view["config"])
            assert cfg["conditions"], "a ready-made page shows only published records"
            assert "link" not in cfg, "it starts unpublished"


def test_contact_fields_and_linked_records_never_reach_a_page():
    jobs = _entity("job_board", "openings")
    with pytest.raises(AppError):
        pages.check_config(jobs, {"title_field": "title", "details": ["hiring_manager_email"]})
    apps = _entity("job_board", "applications")
    with pytest.raises(AppError):
        pages.check_config(apps, {"title_field": "name", "details": ["phone"]})
    crm = parse(dict(TEMPLATES["crm"]))
    rel = next(e for e in crm.entities if any(f.type == "relation" for f in e.fields))
    link = next(f.name for f in rel.fields if f.type == "relation")
    with pytest.raises(AppError):
        pages.check_config(rel, {"title_field": rel.title_field, "details": [link]})


def test_only_role_fields_are_returned():
    posts = _entity("content", "posts")
    cfg = pages.check_config(posts, EXTRAS["content"]["views"][0]["config"])
    cfg["link"] = {"slug": "news"}
    record = {"id": "00000000-0000-0000-0000-000000000001", "title": "Hello", "slug": "hello", "summary": "Hi",
              "body": "# Big\n\nSome **bold** [link](https://x.y) text", "category": "News", "author_name": "Sam",
              "status": "Published", "reviewer_email": "secret@example.com", "publish_on": "2026-11-01", "cover": []}
    out = pages.item("news", cfg, posts, record, full=True)
    flat = str(out)
    assert "secret@example.com" not in flat
    assert out["key"] == "hello"
    assert out["excerpt"] == "Big Some bold link text"
    assert out["cover"] is None


def test_cover_is_served_only_for_images():
    posts = _entity("content", "posts")
    cfg = pages.check_config(posts, EXTRAS["content"]["views"][0]["config"])
    r = {"id": "abc", "cover": [{"id": "f", "content_type": "application/pdf"}]}
    assert pages._cover("news", cfg, posts, r) is None
    r["cover"] = [{"id": "f", "content_type": "image/png"}]
    assert pages._cover("news", cfg, posts, r) == "/api/apps/public-pages/news/cover/abc"


def test_button_goes_to_https_or_a_form():
    posts = _entity("content", "posts")
    with pytest.raises(AppError):
        pages.check_config(posts, {"title_field": "title", "cta": {"label": "Go", "url": "javascript:alert(1)"}})
    cfg = pages.check_config(posts, {"title_field": "title", "cta": {"label": "Contact", "url": "https://example.com"}})
    assert cfg["cta"]["url"] == "https://example.com"

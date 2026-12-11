"""Pages, forms and their logos read as the app itself, so they must not widen what the app's limits allow:
fields only admins see, records limited to their owners, and pictures that could run as a page."""

from types import SimpleNamespace

import pytest

from src.modules.apps import pages
from src.modules.apps import service as S
from src.modules.apps.policy import Actor, AppForbidden
from src.modules.apps.spec import TEMPLATES

EDITOR = Actor(user_id="44444444-4444-4444-4444-444444444444")
ADMIN = Actor(user_id="55555555-5555-5555-5555-555555555555", org_admin=True)


def _app(access):
    return SimpleNamespace(spec=dict(TEMPLATES["crm"]), access=access)


def test_an_editor_cannot_put_hidden_fields_on_a_page_or_form():
    app = _app({"hidden_fields": {"contacts": ["phone"]}})
    page = {"title_field": "full_name", "details": ["role", "phone"]}
    with pytest.raises(AppForbidden, match="phone"):
        S.check_exposure(app, "contacts", "page", page, EDITOR)
    for form in ({"fields": ["full_name", "phone"]}, {"fields": ["full_name"], "prefill": {"phone": "x"}}):
        with pytest.raises(AppForbidden, match="phone"):
            S.check_exposure(app, "contacts", "form", form, EDITOR)
    # Filtering or sorting a page by a hidden field gives it away too.
    with pytest.raises(AppForbidden):
        S.check_exposure(app, "contacts", "page", {"title_field": "full_name",
                                                   "conditions": [{"field": "phone", "op": "starts_with", "value": "+855"}]},
                         EDITOR)
    S.check_exposure(app, "contacts", "page", {"title_field": "full_name", "details": ["role"]}, EDITOR)
    S.check_exposure(app, "contacts", "page", page, ADMIN)  # admins decide what the app shows
    member_admin = _app({"hidden_fields": {"contacts": ["phone"]}, "members": {EDITOR.user_id: "admin"}})
    S.check_exposure(member_admin, "contacts", "page", page, EDITOR)


def test_records_limited_to_their_owners_stay_off_pages():
    app = _app({"rules": {"deals": {"read": "own"}}})
    with pytest.raises(AppForbidden, match="only some deals"):
        S.check_exposure(app, "deals", "page", {"title_field": "title"}, EDITOR)
    S.check_exposure(app, "deals", "page", {"title_field": "title"}, ADMIN)
    # Writing through a form is fine: it adds a record, it shows none.
    S.check_exposure(app, "deals", "form", {"fields": ["title"]}, EDITOR)
    # Only who can read every record is limited by "write: own".
    S.check_exposure(_app({"rules": {"deals": {"read": "all", "write": "own"}}}), "deals", "page",
                     {"title_field": "title"}, EDITOR)


def test_a_form_does_not_list_records_people_see_only_some_of():
    app = _app({"rules": {"accounts": {"read": "team"}}})
    with pytest.raises(AppForbidden, match="account"):
        S.check_exposure(app, "contacts", "form", {"fields": ["full_name", "account"]}, EDITOR)
    hidden_title = _app({"hidden_fields": {"accounts": ["name"]}})
    with pytest.raises(AppForbidden):
        S.check_exposure(hidden_title, "contacts", "form", {"fields": ["full_name", "account"]}, EDITOR)
    S.check_exposure(app, "contacts", "form", {"fields": ["full_name"]}, EDITOR)


def test_other_views_are_not_checked_here():
    app = _app({"hidden_fields": {"contacts": ["phone"]}})
    S.check_exposure(app, "contacts", "grid", {"columns": ["phone"]}, EDITOR)  # reads apply hidden fields themselves


def test_a_cover_is_found_by_the_file_type_the_app_kept():
    """A file field keeps each file's id and name only; the type comes from the app's _files."""
    from src.modules.apps.spec import parse

    posts = parse(dict(TEMPLATES["content"])).entity("posts")
    cfg = {"cover_field": "cover"}
    r = {"id": "abc", "cover": [{"id": "f1", "name": "notes.pdf"}, {"id": "f2", "name": "photo.png"}]}
    assert pages._cover("news", cfg, posts, r) is None
    assert pages._cover("news", cfg, posts, r, {"f1": "application/pdf"}) is None
    assert pages._cover("news", cfg, posts, r, {"f1": "application/pdf", "f2": "image/png"}) == \
        "/api/apps/public-pages/news/cover/abc"
    assert [x["id"] for x in pages._images(r["cover"], {"f2": "image/png"})] == ["f2"]


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["image/svg+xml", "text/html", "application/pdf"])
async def test_a_form_logo_is_never_served_as_anything_but_a_picture(monkeypatch, kind):
    from fastapi import HTTPException

    from src.modules.apps import forms, records as R, router

    view = SimpleNamespace(config={"link": {"access": "public"}, "theme": {"logo_file": "f"}})
    monkeypatch.setattr(forms, "by_slug", _async((SimpleNamespace(), view, None)))
    monkeypatch.setattr(router, "_form_viewer", _async(None))
    monkeypatch.setattr(R, "open_file", _async({"data": b"<svg onload=alert(1)>", "content_type": kind}))
    with pytest.raises(HTTPException) as err:
        await router.form_logo("slug", SimpleNamespace())
    assert err.value.status_code == 404


@pytest.mark.asyncio
async def test_a_form_logo_is_checked_like_its_form_and_sandboxed(monkeypatch):
    from fastapi import HTTPException

    from src.modules.apps import forms, records as R, router

    view = SimpleNamespace(config={"link": {"access": "organization"}, "theme": {"logo_file": "f"}})
    monkeypatch.setattr(forms, "by_slug", _async((SimpleNamespace(), view, None)))
    monkeypatch.setattr(R, "open_file", _async({"data": b"\x89PNG", "content_type": "image/png"}))

    async def signed_out(request, app, link):
        raise HTTPException(status_code=401, detail="sign_in_required")

    monkeypatch.setattr(router, "_form_viewer", signed_out)
    with pytest.raises(HTTPException) as err:
        await router.form_logo("slug", SimpleNamespace())
    assert err.value.status_code == 401

    monkeypatch.setattr(router, "_form_viewer", _async("someone"))
    resp = await router.form_logo("slug", SimpleNamespace())
    assert resp.media_type == "image/png"
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["content-security-policy"].startswith("sandbox")
    assert resp.headers["cache-control"] == "private, no-store"  # an organization form's logo isn't cached publicly


def _async(value):
    async def fn(*args, **kwargs):
        return value

    return fn

"""Only pages of the app are kept as places to open after joining or signing in."""

import pytest

from src.modules.invitations.schemas import InvitationCreate
from src.shared.app_paths import app_path


@pytest.mark.parametrize("path", ["/apps?app=af627df3&entity=deals", "/dashboards?id=1#page-2", "/drive", "/s/abc123"])
def test_pages_of_the_app_are_kept(path):
    assert app_path(path) == path


@pytest.mark.parametrize("path", [
    None, "", "apps", "//evil.example/x", "/\\evil.example", "https://evil.example/", "/x\n//evil.example", "/ apps",
    "/login?next=/apps", "/logout", "/api/auth/me", "/auth/callback", "/invite/accept?token=x", "/oauth/authorize",
    "/" + "a" * 600,
])
def test_other_sites_and_sign_in_pages_are_dropped(path):
    assert app_path(path) is None


def test_an_invitation_keeps_only_a_page_of_the_app():
    base = {"email": "sam@example.com", "role_id": "fb3954a3-f8d4-4d47-8b51-f603fdc12c9e"}
    assert InvitationCreate(**base, next_path="/apps?app=x").next_path == "/apps?app=x"
    assert InvitationCreate(**base, next_path="//evil.example").next_path is None
    assert InvitationCreate(**base).next_path is None

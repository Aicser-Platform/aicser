"""App logos come from the app's own site, best icon first, never SVG; apps with their own place aren't listed twice."""

from src.modules.connections import gateway as G


def test_best_icon_first_and_no_svg():
    html = ('<link rel="icon" href="/favicon-16.png" sizes="16x16"><link rel="icon" type="image/svg+xml" href="/i.svg">'
            '<link rel="apple-touch-icon" href="https://cdn.x.com/touch.png"><link rel="icon" href="/f32.png" sizes="32x32">'
            '<link rel="mask-icon" href="/m.png"><link rel="stylesheet" href="/a.css">')
    assert G.icon_candidates(html, "https://x.com/") == ["https://cdn.x.com/touch.png", "https://x.com/f32.png", "https://x.com/favicon-16.png"]
    assert G.icon_candidates('<link rel="icon" href="http://x.com/a.png">', "https://x.com/") == []


def test_apps_connected_elsewhere_are_not_in_the_list():
    ready = {"gmail", "github"}
    entry = lambda s, n: G.catalog_entry({"service": s, "displayName": n, "authTypes": ["oauth2"]}, ready)
    assert entry("gmail", "Gmail") and entry("github", "GitHub")
    assert {"gmail", "googledrive", "slack", "telegram", "outlook", "onedrive", "dropbox"} <= G.CONNECTED_ELSEWHERE
    assert "github" not in G.CONNECTED_ELSEWHERE


def test_an_app_that_signs_in_is_listed_before_its_sign_in_is_set_up():
    oauth_only = G.catalog_entry({"service": "trello", "displayName": "Trello", "authTypes": ["oauth2"]}, set())
    assert oauth_only["methods"] == ["setup"]
    both = G.catalog_entry({"service": "pipedrive", "displayName": "Pipedrive", "authTypes": ["oauth2", "api_key"]}, set())
    assert both["methods"] == ["key", "setup"]
    ready = G.catalog_entry({"service": "trello", "displayName": "Trello", "authTypes": ["oauth2"]}, {"trello"})
    assert ready["methods"] == ["oauth"]

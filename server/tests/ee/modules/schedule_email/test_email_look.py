"""Scheduled emails: the message first, one way to the dashboard, nothing sent to an outside screenshot service."""

import pytest

S = pytest.importorskip("ee.modules.schedule_email.service")


def test_no_outside_screenshot_service_unless_an_operator_opts_in(monkeypatch):
    monkeypatch.delenv("DASHBOARD_PREVIEW_IMAGE_PROVIDER", raising=False)
    page = S._render_email_html("Weekly sales", "Sales rose 4%.\nView dashboard: https://app.example.com/shared/dashboards?token=abc")
    assert "thum.io" not in page and "Sample" not in page
    assert "Open the dashboard" in page and page.index("Sales rose") < page.index("Open the dashboard")
    monkeypatch.setenv("DASHBOARD_PREVIEW_IMAGE_PROVIDER", "thumio")
    assert S._build_dashboard_screenshot_url("https://app.example.com/shared/dashboards?token=abc").startswith("https://image.thum.io")

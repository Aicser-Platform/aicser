"""Tests for structured API error responses."""

from fastapi import status

from src.core.api_errors import api_error


def test_api_error_shape_without_params():
    exc = api_error(
        "plugin_admin_required",
        status.HTTP_403_FORBIDDEN,
        "Administrator permission required to manage plug-ins",
    )
    assert exc.status_code == 403
    assert exc.detail == {
        "code": "plugin_admin_required",
        "message": "Administrator permission required to manage plug-ins",
        "params": {},
    }


def test_api_error_shape_with_params():
    exc = api_error(
        "plugin_not_installed",
        status.HTTP_404_NOT_FOUND,
        "Plug-in 'acme.chart' is not installed",
        params={"plugin_id": "acme.chart"},
    )
    assert exc.status_code == 404
    assert exc.detail == {
        "code": "plugin_not_installed",
        "message": "Plug-in 'acme.chart' is not installed",
        "params": {"plugin_id": "acme.chart"},
    }

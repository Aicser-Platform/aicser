"""Structured API errors carrying a machine-readable code for client translation."""

from __future__ import annotations

from typing import Any, Mapping, Optional

from fastapi import HTTPException


def api_error(
    code: str,
    status_code: int,
    message: str,
    params: Optional[Mapping[str, Any]] = None,
) -> HTTPException:
    """Return an ``HTTPException`` with shape ``{"detail": {"code", "message", "params"}}``."""
    return HTTPException(
        status_code=status_code,
        detail={
            "code": code,
            "message": message,
            "params": dict(params) if params else {},
        },
    )

"""Which environment this process runs in, and whether its signing secrets are safe to use.

Fails closed: only an explicit development name is development. A process that forgot ENVIRONMENT is production.
Read by core/config.py while settings load, so it imports nothing of the application.
"""

from __future__ import annotations

import os
from typing import Optional

DEV_ENVIRONMENTS = frozenset({"development", "dev", "local", "test"})
MIN_SECRET_LENGTH = 32
# Strings published in this repository's examples and compose files (now or before), and Supabase's demo secret.
_PLACEHOLDER_PARTS = ("change-me", "changeme", "change-in-production", "your-", "your_", "replace-with", "placeholder",
                      "super-secret", "dev-jwt-secret", "9e25a2588fcee7d21ea15fb1a63d5135")
_HOW = "Generate one: openssl rand -hex 32 (Community Edition: ./scripts/setup-env.sh fills .env)."


def environment() -> str:
    return (os.getenv("ENVIRONMENT") or "production").strip().lower()


def is_development() -> bool:
    return environment() in DEV_ENVIRONMENTS


def is_placeholder(value: Optional[str]) -> bool:
    v = (value or "").strip().lower()
    return any(p in v for p in _PLACEHOLDER_PARTS)


def signing_secret(name: str, dev_default: str) -> str:
    """The secret in env var ``name``. Outside development a missing, published or short one stops the start."""
    value = (os.getenv(name) or "").strip()
    if is_development():
        return value or dev_default
    if not value:
        raise ValueError(f"{name} must be set. {_HOW}")
    if is_placeholder(value):
        raise ValueError(f"{name} is a published example value, so anyone could forge sign-ins. {_HOW}")
    if len(value) < MIN_SECRET_LENGTH:
        raise ValueError(f"{name} is shorter than {MIN_SECRET_LENGTH} characters. {_HOW}")
    return value


def shared_jwt_secret() -> str:
    """JWT_SECRET (an identity provider's shared secret, optional): never a published value outside development,
    where an empty one turns HS256 identity tokens off."""
    value = (os.getenv("JWT_SECRET") or "").strip()
    if value and not is_development() and (is_placeholder(value) or len(value) < MIN_SECRET_LENGTH):
        import logging

        logging.getLogger(__name__).error("JWT_SECRET is a published example or too short: tokens signed with it are refused.")
        return ""
    return value

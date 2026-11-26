"""Secrets that travel in request addresses, kept out of the logs.

The HTTP client logs every request it sends ("HTTP Request: POST https://…"). Some services put the credential in the
address itself: Telegram's bot token is part of the path (/bot<id>:<token>/…), and a few APIs take ?key= or ?token=.
This filter rewrites those parts before any handler writes the line."""

from __future__ import annotations

import logging
import re

_PATTERNS = (
    (re.compile(r"/bot\d+:[A-Za-z0-9_-]+"), "/bot***"),
    (re.compile(r"([?&](?:key|api_key|apikey|token|access_token|client_secret|secret|sig|signature)=)[^&\s\"']+", re.I), r"\1***"),
)


def redact(text: str) -> str:
    for pattern, repl in _PATTERNS:
        text = pattern.sub(repl, text)
    return text


class SecretInAddressFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:  # noqa: BLE001 - a malformed record is passed on as it is
            return True
        clean = redact(message)
        if clean != message:
            record.msg, record.args = clean, None
        return True


def install() -> None:
    """On the loggers that write request addresses (idempotent)."""
    for name in ("httpx", "httpcore", "telegram", "telegram.ext", "urllib3", "aiohttp.client"):
        logger = logging.getLogger(name)
        if not any(isinstance(f, SecretInAddressFilter) for f in logger.filters):
            logger.addFilter(SecretInAddressFilter())

"""Delivery addresses that work as passwords (Slack and Teams webhooks, custom webhooks, PagerDuty
keys): encrypted where they are stored, and masked everywhere they are shown. Anyone holding one can
post as the alert, so people who can view alerts never get the value back. Forms send the mask back
unchanged, which keeps the stored value.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

SEALED = "enc:v1:"
MASK = "••••••"
_FIELDS = {"slack": ("webhook_url",), "webhook": ("url",), "pagerduty": ("key",), "teams": ("url",)}


def _fields(channel: Dict[str, Any]) -> tuple:
    return _FIELDS.get(str(channel.get("type") or "").lower(), ())


def _open(value: str) -> str:
    from src.modules.data.utils.credentials import decrypt_text

    return decrypt_text(value[len(SEALED):]) if value.startswith(SEALED) else value


def seal(channels: Optional[List[Any]], stored: Optional[List[Any]] = None) -> List[Any]:
    """For saving. A masked value means "unchanged": the stored one of the same type stays."""
    from src.modules.data.utils.credentials import encrypt_text

    earlier = [c for c in (stored or []) if isinstance(c, dict)]
    out: List[Any] = []
    for channel in channels or []:
        if not isinstance(channel, dict):
            out.append(channel)
            continue
        sealed = dict(channel)
        for field in _fields(channel):
            value = str(channel.get(field) or "")
            if value.startswith(MASK):
                match = next((c for c in earlier if c.get("type") == channel.get("type") and c.get(field)), None)
                if match is None:
                    sealed.pop(field, None)
                    continue
                earlier.remove(match)
                sealed[field] = seal([match])[0][field]
            elif value and not value.startswith(SEALED):
                sealed[field] = SEALED + encrypt_text(value)
        out.append(sealed)
    return out


def reveal(channel: Dict[str, Any]) -> Dict[str, Any]:
    """For sending, and nothing else."""
    opened = dict(channel)
    for field in _fields(channel):
        value = str(channel.get(field) or "")
        if value:
            opened[field] = _open(value)
    return opened


def mask(channels: Optional[List[Any]]) -> List[Any]:
    """For showing: the last four characters, so people can tell two addresses apart."""
    out: List[Any] = []
    for channel in channels or []:
        if not isinstance(channel, dict):
            out.append(channel)
            continue
        shown = dict(channel)
        for field in _fields(channel):
            value = str(channel.get(field) or "")
            if value:
                try:
                    tail = _open(value)[-4:]
                except Exception:  # noqa: BLE001 - a key that changed still shows as set
                    tail = ""
                shown[field] = MASK + tail
        out.append(shown)
    return out


def public_rule(rule: Any) -> Any:
    """A rule as the API returns it."""
    if isinstance(rule, dict) and "channels" in rule:
        return {**rule, "channels": mask(rule.get("channels"))}
    return rule

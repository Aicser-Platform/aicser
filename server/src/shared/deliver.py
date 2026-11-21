"""Send a finished piece of work (a brief, a report) to where people read it: a Teams channel or
a Slack channel (incoming webhooks), or email. Addresses come sealed (channel_secrets.py) and are
opened only here; every webhook must be https and resolve to a public address."""

from __future__ import annotations

import logging
from typing import Any, Dict, List, Optional

import aiohttp

from src.shared.channel_secrets import reveal
from src.shared.outbound import safe_destination

logger = logging.getLogger(__name__)
MAX_TEXT = 3500


async def _post(url: str, payload: Dict[str, Any]) -> bool:
    if not await safe_destination(url, https_only=True):
        logger.warning("delivery skipped: webhook isn't a public https address")
        return False
    async with aiohttp.ClientSession() as session:
        async with session.post(url, json=payload, timeout=aiohttp.ClientTimeout(total=15), allow_redirects=False) as resp:
            if resp.status >= 400:
                logger.error("delivery webhook returned HTTP %s", resp.status)
                return False
    return True


def teams_card(title: str, text: str, link: Optional[str], link_title: str = "Open in Aicser") -> Dict[str, Any]:
    body = [{"type": "TextBlock", "size": "Medium", "weight": "Bolder", "text": title, "wrap": True},
            {"type": "TextBlock", "text": text[:MAX_TEXT], "wrap": True}]
    card = {"$schema": "http://adaptivecards.io/schemas/adaptive-card.json", "type": "AdaptiveCard", "version": "1.4",
            "body": body}
    if link:
        card["actions"] = [{"type": "Action.OpenUrl", "title": link_title, "url": link}]
    return {"type": "message", "attachments": [{"contentType": "application/vnd.microsoft.card.adaptive", "content": card}]}


async def deliver(channels: List[Dict[str, Any]], title: str, text: str, link: Optional[str] = None,
                  organization_id: Optional[str] = None) -> Dict[str, int]:
    """Send to every channel; returns how many went out, how many failed, and how many the organization's
    integration settings held back (Settings › Integrations: write turned off)."""
    from src.shared.integration_access import allowed

    sent = failed = blocked = 0
    for sealed in channels or []:
        ch = reveal(sealed)
        kind = str(ch.get("type") or "").lower()
        if organization_id and not await allowed(organization_id, kind, "write"):
            blocked += 1
            continue
        try:
            if kind == "teams" and ch.get("url"):
                ok = await _post(str(ch["url"]), teams_card(title, text, link))
            elif kind == "slack" and ch.get("webhook_url"):
                ok = await _post(str(ch["webhook_url"]), {"text": f"*{title}*\n{text[:MAX_TEXT]}" + (f"\n<{link}|Open in Aicser>" if link else "")})
            elif kind == "email" and ch.get("emails"):
                from src.shared.transactional_email import send_transactional_email

                await send_transactional_email([str(e) for e in ch["emails"]][:50], title, text + (f"\n\n{link}" if link else ""))
                ok = True
            else:
                ok = False
        except Exception as exc:  # one bad channel never stops the others
            logger.warning("delivery to %s failed: %s", kind, exc)
            ok = False
        sent += int(ok)
        failed += int(not ok)
    return {"sent": sent, "failed": failed, "blocked": blocked}

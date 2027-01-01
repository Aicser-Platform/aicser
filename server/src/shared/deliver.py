"""Send a finished piece of work (a brief, a report) to where people read it: a Teams channel or
a Slack channel (incoming webhooks), email, a person's linked Telegram chat, or a Telegram group or channel connected
to the organization (the Aicser bot; ``{"type": "telegram", "group_id": …}``). Addresses come sealed (channel_secrets.py) and are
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


def _bot_token(*, market: bool = False) -> Optional[str]:
    from src.core.config import settings

    if market:
        m = getattr(settings, "TELEGRAM_MARKET_BOT_TOKEN", None) or None
        if m:
            return m
    return getattr(settings, "TELEGRAM_BOT_TOKEN", None) or None


async def telegram_to_chat(
    chat_id: Any,
    text: str,
    reply_markup: Optional[Dict[str, Any]] = None,
    *,
    market: bool = False,
    html: bool = False,
) -> Optional[int]:
    """A message to a Telegram chat through the Aicser bot (or dedicated Market bot when ``market=True``). Returns the
    sent message's id, or None when the bot isn't set up or Telegram refused. ``html``: Telegram's HTML, sent whole (a
    cut could split a tag), so the caller keeps it short enough."""
    token = _bot_token(market=market)
    if not token or not chat_id:
        return None
    async with aiohttp.ClientSession() as session:
        async with session.post(f"https://api.telegram.org/bot{token}/sendMessage",
                                json={"chat_id": chat_id, "text": text if html else text[:4000], "disable_web_page_preview": True,
                                      **({"parse_mode": "HTML"} if html else {}),
                                      **({"reply_markup": reply_markup} if reply_markup else {})},
                                timeout=aiohttp.ClientTimeout(total=15)) as resp:
            if resp.status >= 400:
                logger.error("Telegram sendMessage returned HTTP %s", resp.status)
                return None
            body = await resp.json(content_type=None)
            return ((body or {}).get("result") or {}).get("message_id")


async def telegram_photo_to_chat(
    chat_id: Any,
    photo: bytes,
    caption: str = "",
    filename: str = "photo.jpg",
    *,
    market: bool = False,
) -> bool:
    """A photo (a shop's payment QR) to a Telegram chat through the Aicser bot (or Market bot when ``market=True``)."""
    token = _bot_token(market=market)
    if not token or not chat_id or not photo:
        return False
    form = aiohttp.FormData()
    form.add_field("chat_id", str(chat_id))
    if caption:
        form.add_field("caption", caption[:1000])
    form.add_field("photo", photo, filename=filename)
    async with aiohttp.ClientSession() as session:
        async with session.post(f"https://api.telegram.org/bot{token}/sendPhoto", data=form,
                                timeout=aiohttp.ClientTimeout(total=30)) as resp:
            if resp.status >= 400:
                logger.error("Telegram sendPhoto returned HTTP %s", resp.status)
                return False
    return True


async def telegram_to_user(user_id: Any, text: str, reply_markup: Optional[Dict[str, Any]] = None, *,
                           html: bool = False) -> bool:
    """To a person's linked Telegram chat through the Aicser bot, optionally with buttons (Bot API reply_markup).
    False when the bot isn't set up or they haven't linked Telegram."""
    if not _bot_token() or not user_id:
        return False
    from sqlalchemy import text as sql

    from src.db.session import async_session

    async with async_session() as db:
        chat_id = (await db.execute(sql("SELECT telegram_chat_id FROM users WHERE id::text = :id"), {"id": str(user_id)})).scalar()
    return bool(chat_id) and (await telegram_to_chat(chat_id, text, reply_markup, **({"html": True} if html else {}))) is not None


async def telegram_audio_to_user(user_id: Any, audio: bytes, *, voice: bool = True, mime: str = "audio/ogg") -> bool:
    """A spoken answer to a person's linked Telegram chat: a voice note (OGG/Opus) or, with ``voice=False``, an audio
    file. False when the bot isn't set up, they haven't linked Telegram, or Telegram refused."""
    token = _bot_token()
    if not token or not user_id or not audio:
        return False
    from sqlalchemy import text as sql

    from src.db.session import async_session

    async with async_session() as db:
        chat_id = (await db.execute(sql("SELECT telegram_chat_id FROM users WHERE id::text = :id"), {"id": str(user_id)})).scalar()
    if not chat_id:
        return False
    field = "voice" if voice else "audio"
    name = "answer.ogg" if voice else ("answer.wav" if "wav" in mime else "answer.mp3")
    form = aiohttp.FormData()
    form.add_field("chat_id", str(chat_id))
    form.add_field(field, audio, filename=name, content_type=mime)
    async with aiohttp.ClientSession() as session:
        async with session.post(f"https://api.telegram.org/bot{token}/send{'Voice' if voice else 'Audio'}", data=form,
                                timeout=aiohttp.ClientTimeout(total=60)) as resp:
            if resp.status >= 400:
                logger.error("Telegram send%s returned HTTP %s", "Voice" if voice else "Audio", resp.status)
                return False
    return True


async def telegram_to_group(organization_id: Optional[str], group_id: Any, text: str) -> bool:
    """To a Telegram group or channel connected to this organization (Settings › Integrations › Telegram) and on.
    Never to another organization's group, and never without knowing whose it is."""
    if not organization_id or not group_id or not _bot_token():
        return False
    from sqlalchemy import text as sql

    from src.db.session import async_session

    try:
        async with async_session() as db:
            chat_id = (await db.execute(sql(
                "SELECT chat_id FROM telegram_groups WHERE id::text = :g AND organization_id::text = :o AND status = 'on'"),
                {"g": str(group_id), "o": str(organization_id)})).scalar()
    except Exception:  # noqa: BLE001 - no groups table (Community edition)
        return False
    return bool(chat_id) and (await telegram_to_chat(chat_id, text)) is not None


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
            elif kind == "telegram" and ch.get("group_id"):
                ok = await telegram_to_group(organization_id, ch["group_id"], f"{title}\n{text}" + (f"\n\n{link}" if link else ""))
            elif kind == "telegram" and ch.get("user_id"):
                ok = await telegram_to_user(ch["user_id"], f"{title}\n{text}" + (f"\n\n{link}" if link else ""))
            else:
                ok = False
        except Exception as exc:  # one bad channel never stops the others
            logger.warning("delivery to %s failed: %s", kind, exc)
            ok = False
        sent += int(ok)
        failed += int(not ok)
    return {"sent": sent, "failed": failed, "blocked": blocked}

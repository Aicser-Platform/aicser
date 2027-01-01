"""
Optional transactional email via SMTP or Resend.

Set in environment (all optional except host/from when sending):
  SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASSWORD,
  SMTP_FROM, SMTP_USE_TLS (default true), SMTP_USE_SSL (default true on port 465)

Legacy aliases accepted: SMTP_USERNAME for SMTP_USER and SMTP_SENDER for SMTP_FROM.
Resend: RESEND_API_KEY, RESEND_FROM

If no provider is configured, sends are skipped and callers should rely on logs.
"""

from __future__ import annotations

import asyncio
import logging
import smtplib
import ssl
import json
import urllib.error
import urllib.request
from email.message import EmailMessage
from typing import Iterable, List, Tuple

logger = logging.getLogger(__name__)


# (filename, bytes, mime type), e.g. a scheduled dashboard's PDF report.
Attachment = Tuple[str, bytes, str]

def smtp_configured() -> bool:
    import os

    from_addr = os.getenv("SMTP_FROM", "").strip() or os.getenv("SMTP_SENDER", "").strip()
    return bool(os.getenv("SMTP_HOST", "").strip() and from_addr)


def resend_configured() -> bool:
    import os

    return bool(os.getenv("RESEND_API_KEY", "").strip() and os.getenv("RESEND_FROM", "").strip())


def _normalize_recipients(recipients: Iterable[str]) -> List[str]:
    out: List[str] = []
    for r in recipients:
        s = (r or "").strip()
        if s and s not in out:
            out.append(s)
    return out


def _send_sync(
    to_addrs: List[str],
    subject: str,
    body_text: str,
    *,
    reply_to: str | None = None,
    config: dict | None = None,
    body_html: str | None = None,
    attachments: "List[Attachment] | None" = None,
) -> None:
    import os

    config = config or {}
    host = str(config.get("host") or os.getenv("SMTP_HOST", "")).strip()
    from_addr = str(
        config.get("from")
        or os.getenv("SMTP_FROM", "").strip()
        or os.getenv("SMTP_SENDER", "").strip()
    ).strip()
    port = int(config.get("port") or os.getenv("SMTP_PORT", "587") or "587")
    user = str(
        config.get("username")
        or os.getenv("SMTP_USER", "").strip()
        or os.getenv("SMTP_USERNAME", "").strip()
    ).strip()
    password = str(config.get("password") or os.getenv("SMTP_PASSWORD", "")).strip()
    if port == 465:
        # 465 is implicit TLS; STARTTLS there just hangs until the timeout (common Resend/Gmail setup).
        use_ssl = True
    elif "use_ssl" in config:
        use_ssl = bool(config.get("use_ssl"))
    else:
        use_ssl_env = os.getenv("SMTP_USE_SSL", "").strip().lower()
        use_ssl = use_ssl_env in ("1", "true", "yes") if use_ssl_env else port == 465
    if "use_tls" in config:
        use_tls = bool(config.get("use_tls"))
    else:
        use_tls = os.getenv("SMTP_USE_TLS", "true").lower() in ("1", "true", "yes")

    smtp_host = host.lower().rstrip(".")
    if (smtp_host == "resend.com" or smtp_host.endswith(".resend.com")) and not password:
        raise RuntimeError("SMTP_PASSWORD is required for Resend SMTP")

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_addr
    msg["To"] = ", ".join(to_addrs)
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(body_text)
    if body_html:
        msg.add_alternative(body_html, subtype="html")
    for name, data, mime in attachments or []:
        maintype, _, subtype = (mime or "application/octet-stream").partition("/")
        msg.add_attachment(data, maintype=maintype, subtype=subtype or "octet-stream", filename=name)

    if use_ssl:
        context = ssl.create_default_context()
        with smtplib.SMTP_SSL(host, port, timeout=30, context=context) as server:
            if user and password:
                server.login(user, password)
            server.send_message(msg)
    elif use_tls:
        context = ssl.create_default_context()
        with smtplib.SMTP(host, port, timeout=30) as server:
            server.starttls(context=context)
            if user and password:
                server.login(user, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=30) as server:
            if user and password:
                server.login(user, password)
            server.send_message(msg)


def _send_resend_sync(
    to_addrs: List[str],
    subject: str,
    body_text: str,
    *,
    reply_to: str | None = None,
    config: dict | None = None,
    body_html: str | None = None,
    attachments: "List[Attachment] | None" = None,
) -> None:
    import os

    config = config or {}
    api_key = str(config.get("api_key") or os.getenv("RESEND_API_KEY", "")).strip()
    from_addr = str(config.get("from") or os.getenv("RESEND_FROM", "")).strip()
    payload = {
        "from": from_addr,
        "to": to_addrs,
        "subject": subject,
        "text": body_text,
    }
    if body_html:
        payload["html"] = body_html
    if reply_to:
        payload["reply_to"] = reply_to
    if attachments:
        import base64

        payload["attachments"] = [
            {"filename": name, "content": base64.b64encode(data).decode("ascii")} for name, data, _ in attachments
        ]

    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            # Resend's edge rejects the default Python-urllib agent with a 403.
            "User-Agent": "aicser-mailer/1.0",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            if response.status >= 400:
                raise RuntimeError(f"Resend returned HTTP {response.status}")
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:500]
        raise RuntimeError(f"Resend returned HTTP {exc.code}: {detail}") from exc


async def send_transactional_email(
    recipients: Iterable[str],
    subject: str,
    body_text: str,
    *,
    reply_to: str | None = None,
    body_html: str | None = None,
    attachments: "List[Attachment] | None" = None,
) -> bool:
    """
    Send a plain-text email if SMTP or Resend is configured. Returns True if send succeeded.
    """
    to_addrs = _normalize_recipients(recipients)
    if not to_addrs:
        logger.debug("Transactional email skipped: no recipients")
        return False

    try:
        from src.core.system_settings.runtime_config import get_effective_email_config

        email_config = await get_effective_email_config()
    except Exception:
        logger.exception("Failed to resolve runtime email config; falling back to env")
        email_config = {"provider": "smtp" if smtp_configured() else "resend", "enabled": smtp_configured() or resend_configured()}

    if not email_config.get("enabled"):
        logger.warning(
            "Transactional email skipped: no usable provider (source=%s provider=%s; set SMTP_HOST/SMTP_FROM, "
            "RESEND_API_KEY/RESEND_FROM, or Settings > Outbound email)",
            email_config.get("source"),
            email_config.get("provider"),
        )
        return False

    try:
        if email_config.get("provider") == "smtp":
            await asyncio.to_thread(
                _send_sync, to_addrs, subject, body_text, reply_to=reply_to, config=email_config, body_html=body_html,
                attachments=attachments,
            )
        else:
            await asyncio.to_thread(
                _send_resend_sync, to_addrs, subject, body_text, reply_to=reply_to, config=email_config, body_html=body_html,
                attachments=attachments,
            )
        # Neither addresses nor the subject are logged: a subject can carry a sign-in code.
        logger.info("Transactional email sent provider=%s recipients=%d", email_config.get("provider"), len(to_addrs))
        return True
    except Exception as e:
        logger.warning(
            "Transactional email failed provider=%s host=%s port=%s recipients=%d: %s",
            email_config.get("provider"), email_config.get("host"), email_config.get("port"), len(to_addrs),
            type(e).__name__,
        )
        return False

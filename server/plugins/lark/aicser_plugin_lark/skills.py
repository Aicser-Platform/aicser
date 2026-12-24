"""Lark / Feishu AI Skills: thin, validated wrappers over the Open Platform APIs."""

from __future__ import annotations

import json as _json
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

import httpx

from .client import LarkClient, LarkError

MAX_TEXT_CHARS = 4000


def _client(config: Optional[Dict[str, Any]], transport: Optional[httpx.AsyncBaseTransport]) -> LarkClient:
    return LarkClient.from_config(config, transport=transport)


def _to_unix(value: str | int | float) -> str:
    """Accept unix seconds or ISO-8601; Lark wants unix seconds as a string."""
    if isinstance(value, (int, float)):
        return str(int(value))
    text = str(value).strip()
    if text.isdigit():
        return text
    dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return str(int(dt.timestamp()))


async def lark_search_docs(
    query: str, *, count: int = 10, config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Dict[str, Any]:
    q = (query or "").strip()
    if not q:
        raise LarkError("A search query is required")
    data = await _client(config, transport).request(
        "POST", "/open-apis/suite/docs-api/search/object",
        json={"search_key": q, "count": max(1, min(int(count or 10), 50)), "offset": 0},
    )
    items: List[Dict[str, Any]] = [
        {"title": e.get("title"), "token": e.get("docs_token"), "type": e.get("docs_type"), "owner_id": e.get("owner_id")}
        for e in data.get("docs_entities") or []
    ]
    return {"status": "ok", "query": q, "results": items, "has_more": bool(data.get("has_more"))}


async def lark_create_doc(
    title: str, *, folder_token: Optional[str] = None, config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Dict[str, Any]:
    name = (title or "").strip()[:800]
    if not name:
        raise LarkError("A document title is required")
    body: Dict[str, Any] = {"title": name}
    if folder_token:
        body["folder_token"] = folder_token
    data = await _client(config, transport).request("POST", "/open-apis/docx/v1/documents", json=body)
    doc = data.get("document") or {}
    return {"status": "ok", "document_id": doc.get("document_id"), "title": doc.get("title", name)}


async def lark_send_message(
    chat_id: str, text: str, *, config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Dict[str, Any]:
    if not (chat_id or "").strip():
        raise LarkError("chat_id is required")
    msg = (text or "").strip()
    if not msg:
        raise LarkError("Message text is required")
    if len(msg) > MAX_TEXT_CHARS:
        raise LarkError(f"Message is longer than {MAX_TEXT_CHARS} characters")
    data = await _client(config, transport).request(
        "POST", "/open-apis/im/v1/messages", params={"receive_id_type": "chat_id"},
        json={"receive_id": chat_id.strip(), "msg_type": "text", "content": _json.dumps({"text": msg})},
    )
    return {"status": "ok", "message_id": data.get("message_id")}


async def lark_list_events(
    calendar_id: str, start: str | int, end: str | int, *, config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Dict[str, Any]:
    if not (calendar_id or "").strip():
        raise LarkError("calendar_id is required")
    data = await _client(config, transport).request(
        "GET", f"/open-apis/calendar/v4/calendars/{calendar_id.strip()}/events",
        params={"start_time": _to_unix(start), "end_time": _to_unix(end), "page_size": 100},
    )
    events = [
        {
            "event_id": e.get("event_id"),
            "summary": e.get("summary"),
            "start": (e.get("start_time") or {}).get("timestamp"),
            "end": (e.get("end_time") or {}).get("timestamp"),
            "status": e.get("status"),
        }
        for e in data.get("items") or []
    ]
    return {"status": "ok", "events": events}


async def lark_create_approval(
    approval_code: str, form: List[Dict[str, Any]], *, user_id: Optional[str] = None,
    open_id: Optional[str] = None, config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Dict[str, Any]:
    if not (approval_code or "").strip():
        raise LarkError("approval_code is required")
    if not user_id and not open_id:
        raise LarkError("The requester's user_id or open_id is required")
    body: Dict[str, Any] = {"approval_code": approval_code.strip(), "form": _json.dumps(form or [])}
    if user_id:
        body["user_id"] = user_id
    if open_id:
        body["open_id"] = open_id
    data = await _client(config, transport).request("POST", "/open-apis/approval/v4/instances", json=body)
    return {"status": "ok", "instance_code": data.get("instance_code")}


async def lark_create_task(
    summary: str, *, due: Optional[str | int] = None, assignee_ids: Optional[List[str]] = None,
    description: Optional[str] = None, config: Optional[Dict[str, Any]] = None,
    transport: Optional[httpx.AsyncBaseTransport] = None,
) -> Dict[str, Any]:
    title = (summary or "").strip()
    if not title:
        raise LarkError("A task summary is required")
    body: Dict[str, Any] = {"summary": title[:3000]}
    if description:
        body["description"] = description[:3000]
    if due is not None:
        body["due"] = {"timestamp": str(int(_to_unix(due)) * 1000), "is_all_day": False}
    if assignee_ids:
        body["members"] = [{"id": uid, "type": "user", "role": "assignee"} for uid in assignee_ids]
    data = await _client(config, transport).request("POST", "/open-apis/task/v2/tasks", json=body)
    task = data.get("task") or {}
    return {"status": "ok", "task_guid": task.get("guid"), "url": task.get("url")}

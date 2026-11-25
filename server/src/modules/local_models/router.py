"""Settings › AI providers › Local models: what runs on this machine, what to add, and downloading it."""

from __future__ import annotations

from typing import Any, Dict, Optional, Union

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from src.core.edition import is_ee_enabled
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.local_models import engines as E

router = APIRouter()
Token = Union[str, dict]


async def _who(token: Any) -> str:
    from src.modules.data.services.governed_sql import caller_from_token

    return caller_from_token(token).user_id


async def _manager(token: Any) -> str:
    """Whoever sets up AI for everyone: an organization admin (Enterprise); any signed-in person on Community."""
    user_id = await _who(token)
    if is_ee_enabled():
        from src.db.session import async_session
        from src.modules.authentication.rbac.guard import require_permission
        from src.modules.pricing.feature_gate import get_user_organization_id

        async with async_session() as db:
            org = await get_user_organization_id(user_id, db)
        await require_permission(user_id, "org:edit", organization_id=str(org) if org else None)
        return f"org:{org}"
    return f"user:{user_id}"


async def _address(endpoint: str) -> str:
    from src.shared.datasource_target import api_url_refusal

    base = E.root(endpoint)
    if not base.startswith(("http://", "https://")) or len(base) > 300:
        raise HTTPException(status_code=400, detail="Enter the server's address, starting with http:// or https://.")
    if "169.254.169.254" in base or "metadata.google" in base.lower():
        raise HTTPException(status_code=400, detail="That address isn't allowed.")
    refusal = await api_url_refusal(base)
    if refusal:
        raise HTTPException(status_code=400, detail={"code": "private_address", "message": refusal})
    return base


def _model(name: str) -> str:
    name = (name or "").strip()
    if not E.MODEL_NAME.fullmatch(name) or ".." in name:
        raise HTTPException(status_code=400, detail="That isn't a model name.")
    return name


@router.get("")
async def overview(token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """What can be done here: hosted Aicser can't see people's own computers, so those models run in Aicser Desktop."""
    from src.shared.datasource_target import private_targets_allowed

    await _who(token)
    return {"this_machine": private_targets_allowed(), "search": E.search_enabled()}


@router.get("/detect")
async def detect(token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    from src.shared.datasource_target import private_targets_allowed

    await _manager(token)
    return {"servers": await E.detect() if private_targets_allowed() else []}


class AddressBody(BaseModel):
    endpoint: str = Field(min_length=1, max_length=300)
    api_key: Optional[str] = Field(None, max_length=2000)


@router.post("/look")
async def look(body: AddressBody, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """What answers at an address, and its models."""
    await _who(token)
    found = await E.identify(await _address(body.endpoint), body.api_key or None, timeout=8.0)
    if not found:
        raise HTTPException(status_code=502, detail="No model server answered there. Check the address, and that the server is running.")
    return found


class PullBody(BaseModel):
    endpoint: str = Field(min_length=1, max_length=300)
    name: str = Field(min_length=1, max_length=260)


@router.post("/pull")
async def pull(body: PullBody, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    owner, base, name = await _manager(token), await _address(body.endpoint), _model(body.name)
    found = await E.identify(base)
    if not found or found["kind"] != "ollama":
        raise HTTPException(status_code=400, detail="Aicser downloads into Ollama. In other servers, add the model there; it then shows up here.")
    E.start_pull(owner, base, name)
    return {"progress": E.progress(owner, base, name) or {"name": name, "status": "starting", "completed": 0, "total": 0}}


@router.get("/pull")
async def pull_progress(endpoint: str = Query(..., max_length=300), name: str = Query(..., max_length=260),
                        token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    return {"progress": E.progress(await _manager(token), await _address(endpoint), _model(name))}


@router.post("/pull/cancel")
async def pull_cancel(body: PullBody, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    E.cancel_pull(await _manager(token), await _address(body.endpoint), _model(body.name))
    return {"ok": True}


@router.post("/remove")
async def remove(body: PullBody, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    await _manager(token)
    try:
        await E.delete_model(await _address(body.endpoint), _model(body.name))
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail=str(exc)[:200] or "The server couldn't be reached.") from exc
    return {"ok": True}


@router.get("/search")
async def search(q: str = Query(..., min_length=2, max_length=80), token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    await _who(token)
    if not E.search_enabled():
        raise HTTPException(status_code=404, detail="Searching for models is turned off here.")
    try:
        return {"models": await E.search(q)}
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Hugging Face couldn't be reached.") from exc


@router.get("/search/files")
async def files(repo: str = Query(..., max_length=200), token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    await _who(token)
    if not E.search_enabled() or not E.REPO.fullmatch(repo) or ".." in repo:
        raise HTTPException(status_code=404, detail="Not found")
    try:
        return await E.model_files(repo)
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Hugging Face couldn't be reached.") from exc

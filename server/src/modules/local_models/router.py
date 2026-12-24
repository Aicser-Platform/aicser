"""Settings › AI providers › Local models: what runs on this machine, what to add, and downloading it."""

from __future__ import annotations

from typing import Any, Dict, Optional, Union

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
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
    # For a server behind a gateway or a company certificate; a blank value uses what is saved for the local server.
    headers: Optional[Dict[str, str]] = None
    ca_cert: Optional[str] = Field(None, max_length=20000)
    proxy: Optional[str] = Field(None, max_length=300)
    use_saved: bool = False


@router.post("/look")
async def look(body: AddressBody, request: Request, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """What answers at an address, and its models."""
    from src.modules.local_models.checks import Connection, clean_headers, valid_ca_cert

    user_id = await _who(token)
    endpoint = await _address(body.endpoint)
    saved: Dict[str, Any] = {}
    if body.use_saved:
        from src.modules.user.router import saved_local_store

        saved = await saved_local_store(request, user_id)
    try:
        given = clean_headers(body.headers) if body.headers is not None else {}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    from src.modules.ai.provider_key_store import stored_headers

    old_headers = stored_headers(saved) if saved else {}
    headers = {k: v or old_headers.get(k, "") for k, v in given.items()} if body.headers is not None else old_headers
    ca = (body.ca_cert or "").strip() or str(saved.get("ca_cert") or "")
    if not valid_ca_cert(ca):
        raise HTTPException(status_code=400, detail="The certificate couldn't be read. Paste the authority's certificate in PEM form.")
    # Not sent, or shown with its password hidden: the saved one; an empty value: none.
    proxy = str(saved.get("proxy") or "") if body.proxy is None or "••••" in body.proxy else body.proxy.strip()
    if proxy and not proxy.startswith(("http://", "https://", "socks5://")):
        raise HTTPException(status_code=400, detail="The proxy address must start with http://, https:// or socks5://")
    key = (body.api_key or "").strip()
    if not key or key.startswith("••"):
        key = str(saved.get("api_key") or "")
    conn = Connection(endpoint=endpoint, api_key=key, headers={k: v for k, v in headers.items() if v},
                      ca_cert=ca, proxy=proxy)
    try:
        found = await E.identify(endpoint, key or None, timeout=8.0, client=conn.client(8.0))
    except Exception as exc:  # noqa: BLE001 - a certificate or proxy problem, in words
        raise HTTPException(status_code=502, detail=f"Couldn't reach it: {str(exc)[:160]}")
    if not found:
        raise HTTPException(status_code=502, detail="No model server answered there. Check the address, and that the server is running.")
    return found


class PullBody(BaseModel):
    endpoint: str = Field(min_length=1, max_length=300)
    name: str = Field(min_length=1, max_length=260)


# ── The one model list (EE: the vetted AicserAI catalog; shared with Aicser Desktop and the Model Library) ──

async def _allow_list(token: Any) -> list:
    """The organization's allow-list (Agent rules › On-device models): empty = every vetted model."""
    if not is_ee_enabled():
        return []
    from src.db.session import async_session
    from src.modules.agent import policy as P
    from src.modules.pricing.feature_gate import get_user_organization_id

    async with async_session() as db:
        org = await get_user_organization_id(await _who(token), db)
    return list(((await P.get_policy(str(org)) if org else {}).get("device") or {}).get("allowed_models") or [])


def _catalog():
    if not is_ee_enabled():
        raise HTTPException(status_code=404, detail="The vetted model list comes with Aicser Enterprise.")
    from src.modules.ai.aicser_ai import catalog as C

    return C


def _this_machine() -> Dict[str, Any]:
    """This server's memory (self-hosted: the models run here)."""
    import os

    try:
        ram = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 1024 ** 3
    except (ValueError, OSError, AttributeError):
        ram = None
    return {"ram_gb": round(ram, 1) if ram else None}


@router.get("/catalog")
async def catalog(licence: str = Query("usable", pattern="^(usable|open|all)$"), role: Optional[str] = Query(None, max_length=20),
                  ram_gb: Optional[float] = Query(None, ge=0, le=4096), vram_gb: Optional[float] = Query(None, ge=0, le=1024),
                  gpu: bool = False, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """Vetted models: licence verdict, what we measured, whether each fits (this server, or the machine described),
    in the order worth trying: fitting first, then measured quality. Only the organization's allowed ones."""
    from src.shared.datasource_target import private_targets_allowed

    C = _catalog()
    allowed = await _allow_list(token)
    machine = _this_machine() if ram_gb is None and private_targets_allowed() else {"ram_gb": ram_gb, "vram_gb": vram_gb}
    from src.modules.ai.aicser_ai.fetch import models_dir

    from src.modules.ai.aicser_ai.library import pull_ref

    models = C.discover(ram_gb=machine.get("ram_gb"), vram_gb=vram_gb, gpu=gpu, role=role, licence=licence, allowed=allowed or None)
    for m in models:
        found = C.get(str(m["id"]))
        m["pull_ref"] = pull_ref(found) if found else None  # the exact Ollama name (hf.co/<repo>:<quant>)
    return {"models": models,
            "machine": machine, "restricted": bool(allowed), "can_download_file": bool(is_ee_enabled() and models_dir())}


def _check_allowed(name: str, allowed: list) -> None:
    """With an allow-list, only the listed models (by catalog id or their download names) may be added."""
    if not allowed:
        return
    from src.modules.ai.aicser_ai import catalog as C

    found = C.find(name)
    if not found or found.id not in allowed:
        raise HTTPException(status_code=403, detail="Your organization allows only the models an admin chose (Agent rules › On-device models).")


class DownloadBody(BaseModel):
    model_id: str = Field(min_length=1, max_length=80)
    licence_read: bool = False


_downloads: Dict[str, Dict[str, Any]] = {}


@router.post("/download")
async def download(body: DownloadBody, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    """A vetted model's GGUF file straight into the folder this server's llama.cpp serves (no Ollama needed):
    pinned, checksum-checked, recorded with its licence."""
    import asyncio

    await _manager(token)
    C = _catalog()
    from src.modules.ai.aicser_ai import fetch as F

    out = F.models_dir()
    if out is None:
        raise HTTPException(status_code=409, detail="No models folder here (AISER_MODELS_DIR, with the AicserAI overlay).")
    m = C.get(body.model_id)
    if m is None or not m.gguf_file:
        raise HTTPException(status_code=404, detail="Not a vetted model with a file to download.")
    if m.verdict == "avoid" or (m.verdict == "review" and not body.licence_read):
        raise HTTPException(status_code=409, detail=f"{m.licence}: read the licence first." if m.verdict == "review"
                            else f"{m.licence} doesn't allow commercial use.")
    _check_allowed(m.id, await _allow_list(token))
    state = _downloads.get(m.id)
    if state and state.get("status") == "downloading":
        return {"progress": state}
    _downloads[m.id] = state = {"model_id": m.id, "status": "downloading", "completed": 0, "total": 0}

    def tick(done: int, total: int) -> None:
        state.update(completed=done, total=total)

    async def run() -> None:
        try:
            got = await F.download_async(m, out, tick)
            state.update(status="done", file=got["file"])
        except Exception as exc:  # noqa: BLE001 - said on the progress, the file is gone
            state.update(status="failed", error=str(exc)[:300])

    asyncio.create_task(run())
    return {"progress": state}


@router.get("/download")
async def download_progress(model_id: str = Query(..., max_length=80), token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    await _manager(token)
    return {"progress": _downloads.get(model_id)}


@router.post("/pull")
async def pull(body: PullBody, token: Token = Depends(JWTCookieBearer())) -> Dict[str, Any]:
    owner, base, name = await _manager(token), await _address(body.endpoint), _model(body.name)
    _check_allowed(name, await _allow_list(token))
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

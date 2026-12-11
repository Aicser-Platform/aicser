"""Files kept with a notebook: its Python reads them by name (pd.read_csv("sales.csv")), in the browser and in
scheduled runs. Whoever can open the notebook can read them; whoever can edit it can add and remove them."""

from __future__ import annotations

import mimetypes
import re
import unicodedata
from typing import Any, Dict, List, Optional, Union
from urllib.parse import quote

from fastapi import APIRouter, Depends, File, HTTPException, Response, UploadFile
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.services.governed_sql import caller_from_token
from src.modules.notebooks.models import Notebook, NotebookFile
from src.modules.notebooks.notebook_access import load_notebook, notebook_uuid

router = APIRouter()

MAX_FILE = 25 * 1024 * 1024
MAX_TOTAL = 100 * 1024 * 1024
MAX_FILES = 50
_HIDDEN = re.compile(r"[\x00-\x1f\x7f/\\:*?\"<>|]+")


def _storage() -> Any:
    from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

    return UploadDatasourceStorageService()


def clean_name(name: Optional[str]) -> str:
    """The name Python opens it by: no folders, nothing hidden."""
    name = unicodedata.normalize("NFC", (name or "").replace("\\", "/").rsplit("/", 1)[-1])
    name = _HIDDEN.sub("_", name).strip().lstrip(".")
    if len(name) > 120:
        stem, dot, ext = name.rpartition(".")
        name = f"{stem[:110]}.{ext[:8]}" if dot else name[:120]
    if not name:
        raise HTTPException(status_code=400, detail="This file has no name.")
    return name


def listed(f: NotebookFile) -> Dict[str, Any]:
    return {"name": f.name, "size": f.size, "created_at": f.created_at.isoformat() if f.created_at else None}


async def of_notebook(db: AsyncSession, notebook_id: Any) -> List[NotebookFile]:
    return list((await db.execute(
        select(NotebookFile).where(NotebookFile.notebook_id == notebook_id).order_by(NotebookFile.name))).scalars())


async def find(db: AsyncSession, notebook_id: Any, name: str) -> NotebookFile:
    row = (await db.execute(select(NotebookFile).where(
        NotebookFile.notebook_id == notebook_id, NotebookFile.name == name))).scalar_one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="File not found")
    return row


async def content(f: NotebookFile) -> bytes:
    return await _storage().get_file(f.object_key, str(f.project_id) if f.project_id else None)


async def keep(db: AsyncSession, nb: Notebook, name: str, data: bytes, user_id: str,
               row: Optional[NotebookFile] = None) -> NotebookFile:
    """Store a file's bytes and put it on the notebook's list (the caller commits)."""
    key = await _storage().store_file(
        data, str(nb.project_id) if nb.project_id else None, name,
        mimetypes.guess_type(name)[0] or "application/octet-stream", f"notebook-{nb.id}",
        organization_id=str(nb.organization_id) if nb.organization_id else None, user_id=user_id)
    row = row or NotebookFile(notebook_id=nb.id, name=name)
    row.size, row.object_key, row.project_id, row.added_by = len(data), key, nb.project_id, notebook_uuid(user_id)
    db.add(row)
    return row


@router.get("/{notebook_id}/files")
async def list_files(notebook_id: str, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                     db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """The files kept with a notebook."""
    nb = await load_notebook(db, notebook_id, caller_from_token(current_token), write=False)
    return {"files": [listed(f) for f in await of_notebook(db, nb.id)]}


@router.post("/{notebook_id}/files", status_code=201)
async def add_file(notebook_id: str, file: UploadFile = File(...),
                   current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                   db: AsyncSession = Depends(get_async_session)) -> Dict[str, Any]:
    """Keep a file with a notebook; one of the same name is replaced."""
    caller = caller_from_token(current_token)
    nb = await load_notebook(db, notebook_id, caller, write="content")
    name = clean_name(file.filename)
    data = await file.read(MAX_FILE + 1)
    if len(data) > MAX_FILE:
        raise HTTPException(status_code=413, detail="A notebook file can be up to 25 MB. Upload larger data in Connections.")
    # One upload at a time per notebook, so the limits hold and a name is stored once.
    await db.execute(select(Notebook.id).where(Notebook.id == nb.id).with_for_update())
    files = await of_notebook(db, nb.id)
    old = next((f for f in files if f.name == name), None)
    if not old and len(files) >= MAX_FILES:
        raise HTTPException(status_code=400, detail=f"A notebook keeps up to {MAX_FILES} files. Remove one first.")
    if sum(f.size for f in files if f is not old) + len(data) > MAX_TOTAL:
        raise HTTPException(status_code=413, detail="This notebook's files can be up to 100 MB in all. Remove one first.")
    replaced = (old.object_key, str(old.project_id) if old.project_id else None) if old else None
    row = await keep(db, nb, name, data, caller.user_id, old)
    await db.commit()
    await db.refresh(row)
    if replaced and replaced[0] != row.object_key:
        await _storage().delete_file(*replaced)
    return listed(row)


@router.get("/{notebook_id}/files/{name}")
async def get_file(notebook_id: str, name: str, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                   db: AsyncSession = Depends(get_async_session)) -> Response:
    nb = await load_notebook(db, notebook_id, caller_from_token(current_token), write=False)
    row = await find(db, nb.id, name)
    return Response(await content(row), media_type="application/octet-stream", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(row.name)}", "X-Content-Type-Options": "nosniff"})


@router.delete("/{notebook_id}/files/{name}", status_code=204)
async def remove_file(notebook_id: str, name: str, current_token: Union[str, dict] = Depends(JWTCookieBearer()),
                      db: AsyncSession = Depends(get_async_session)) -> None:
    nb = await load_notebook(db, notebook_id, caller_from_token(current_token), write="content")
    row = await find(db, nb.id, name)
    key, project = row.object_key, str(row.project_id) if row.project_id else None
    await db.delete(row)
    await db.commit()
    await _storage().delete_file(key, project)

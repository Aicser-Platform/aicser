"""Export everything a person can open in a project, in open formats, as one zip that lands in their
Drive (Uploads) — the way out is part of the product.

Every file is fetched through its own module's route as the person (route_invoker), so the export
holds exactly what they may open: Word-ready documents and slides as their JSON, sheets as .xlsx,
notebooks as .ipynb, apps as their own zip (definition, records, automations), uploads and knowledge
documents as the originals, and the rest (dashboards, charts, recipes, pipelines, alerts, models,
decisions) as their JSON definitions. manifest.json lists what's inside and anything that couldn't be
exported, with the reason.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import re
import tempfile
import uuid
import zipfile
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional

logger = logging.getLogger(__name__)

MAX_TOTAL_BYTES = int(os.getenv("WORKSPACE_EXPORT_MAX_BYTES", str(4 * 1024 ** 3)))
ITEM_TIMEOUT = 120.0


def _safe(name: str, used: set) -> str:
    base = re.sub(r"[^\w.\- ()]+", "_", name or "untitled").strip(" ._")[:120] or "untitled"
    out, n = base, 2
    while out.lower() in used:
        stem, dot, ext = base.rpartition(".")
        out = f"{stem} ({n}).{ext}" if dot and stem else f"{base} ({n})"
        n += 1
    used.add(out.lower())
    return out


async def build(file_id: str, user_id: str, organization_id: Optional[str], project_id: Optional[str]) -> Dict[str, Any]:
    from src.core.route_invoker import _bound_app, invoke_route
    from src.core.route_tools import ensure_route_tools
    from src.core.tool_registry import ToolCaller
    from src.modules.files import pipeline
    from src.modules.workspace import service
    from src.modules.workspace.sources import SOURCES

    await asyncio.to_thread(ensure_route_tools)
    app = _bound_app()
    caller = ToolCaller(user_id=user_id, organization_id=organization_id, project_id=project_id)
    listing = await service.list_files(app, caller, limit=100_000)
    by_type = {s.type: s for s in SOURCES}
    manifest: Dict[str, Any] = {"exported_at": datetime.now(timezone.utc).isoformat(), "organization_id": organization_id,
                                "project_id": project_id, "by": user_id, "files": [], "problems": []}
    total = 0
    tmp = tempfile.NamedTemporaryFile(delete=False, suffix=".zip")
    tmp.close()
    try:
        used: Dict[str, set] = {}
        with zipfile.ZipFile(tmp.name, "w", compression=zipfile.ZIP_DEFLATED, allowZip64=True) as z:
            for f in listing["files"]:
                if f["type"] == "upload" and f["id"] == file_id:
                    continue  # this export itself
                src = by_type.get(f["type"])
                folder = (src.category if src else "other") + "/" + f["type"]
                names = used.setdefault(folder, set())
                try:
                    exp = src.export if src else None
                    if exp:
                        from src.modules.workspace.service import _entry

                        entry = _entry(app, exp.route)
                        if entry is None:
                            raise RuntimeError("not available in this edition")
                        out = await invoke_route(caller, entry, {exp.param: f["id"]}, app=app, timeout=ITEM_TIMEOUT, raw=exp.raw)
                        if exp.raw:
                            body = out["content"]
                            name = f["name"] if not exp.ext else f"{f['name']}.{exp.ext}"
                        else:
                            body = json.dumps(out.get("data"), ensure_ascii=False, indent=1, default=str).encode()
                            name = f"{f['name']}.{exp.ext if exp.ext not in ('', 'json') else 'json'}"
                    else:
                        body = json.dumps(f, ensure_ascii=False, indent=1, default=str).encode()
                        name = f"{f['name']}.json"
                    if total + len(body) > MAX_TOTAL_BYTES:
                        manifest["problems"].append({"type": f["type"], "id": f["id"], "name": f["name"], "reason": "export size limit reached"})
                        continue
                    path = f"{folder}/{_safe(name, names)}"
                    z.writestr(path, body)
                    total += len(body)
                    manifest["files"].append({"type": f["type"], "id": f["id"], "name": f["name"], "path": path, "bytes": len(body)})
                except Exception as exc:  # one file that can't be exported is listed, the rest go on
                    manifest["problems"].append({"type": f["type"], "id": f["id"], "name": f["name"], "reason": str(exc)[:200]})
            # Reading templates aren't Drive files but are part of the work
            try:
                from src.modules.workspace.service import _entry

                entry = _entry(app, "files.list_templates")
                if entry is not None:
                    out = await invoke_route(caller, entry, {"project_id": project_id} if project_id else {}, app=app)
                    z.writestr("files/reading-templates.json", json.dumps(out.get("data"), ensure_ascii=False, indent=1, default=str))
            except Exception as exc:
                manifest["problems"].append({"type": "templates", "reason": str(exc)[:200]})
            manifest["counts"] = {}
            for item in manifest["files"]:
                manifest["counts"][item["type"]] = manifest["counts"].get(item["type"], 0) + 1
            z.writestr("manifest.json", json.dumps(manifest, ensure_ascii=False, indent=1))
            z.writestr("README.txt", "Aicser workspace export.\n\nmanifest.json lists every file, where it is in this zip, and "
                       "anything that couldn't be exported. Documents and slides are the editor's JSON (Aicser imports them "
                       "back); sheets are .xlsx; notebooks .ipynb; apps are their own export zip (definition, records, "
                       "automations); uploads are the original files.\n")
        with open(tmp.name, "rb") as fh:
            data = fh.read()
        from src.modules.data.services.upload_datasource_storage_service import UploadDatasourceStorageService

        key = await UploadDatasourceStorageService().store_file(data, project_id, f"workspace-export-{file_id}.zip",
                                                                "application/zip", f"files-{file_id}",
                                                                organization_id=organization_id, user_id=user_id)
        await pipeline._update(uuid.UUID(file_id), storage_key=key, size=len(data), sha256=hashlib.sha256(data).hexdigest(),
                               status="ready", kind="other", detail={"reason": "workspace export",
                                                                       "files": len(manifest["files"]),
                                                                       "problems": len(manifest["problems"])})
        return {"files": len(manifest["files"]), "problems": len(manifest["problems"]), "bytes": len(data)}
    except Exception as exc:
        logger.exception("workspace export failed")
        await pipeline._update(uuid.UUID(file_id), status="failed", error=str(exc)[:480])
        return {"error": str(exc)[:200]}
    finally:
        try:
            os.unlink(tmp.name)
        except OSError:
            pass


async def start(user_id: str, organization_id: Optional[str], project_id: Optional[str]) -> Dict[str, Any]:
    """Make the export's Drive entry (status processing) and queue the job that fills it."""
    from src.db.session import async_session
    from src.modules.files.models import WorkspaceFile
    from src.shared.jobs.client import enqueue_job

    def u(v: Optional[str]) -> Optional[uuid.UUID]:
        return uuid.UUID(str(v)) if v else None

    fid = uuid.uuid4()
    name = f"Workspace export {datetime.now(timezone.utc).strftime('%Y-%m-%d %H%M')}.zip"
    async with async_session() as db:
        db.add(WorkspaceFile(id=fid, name=name, ext="zip", mime="application/zip", size=0,
                             sha256=f"pending-{fid.hex}"[:64], user_id=u(user_id), organization_id=u(organization_id),
                             project_id=u(project_id), kind="other", kind_chosen_by="person", status="processing",
                             detail={"reason": "workspace export"}))
        await db.commit()
    await enqueue_job("export_workspace", file_id=str(fid), user_id=user_id, organization_id=organization_id,
                      project_id=project_id)
    return {"file_id": str(fid), "name": name}

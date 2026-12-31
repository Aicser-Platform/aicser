"""Which version of a document is current.

"Travel Policy 2023.pdf" and "Travel Policy 2025.pdf" are the same document in two editions: the later one replaces
the earlier, and search ranks the replaced one lower and says it is an older version. Editions are told apart by
what the names say (a year, a version number), never by upload time: an old file uploaded today is still old. When
the names can't tell two same-named documents apart, a person is asked which one stands (the weekly review lists it),
and their answer is final.

Stored on the document's metadata (``version``): ``replaced_by`` / ``replaced_by_name`` (the newer document),
``how`` (read from the names, or a person), and ``ask_with`` (a same-named document nobody has ordered yet).
"""

from __future__ import annotations

import logging
import re
from typing import Any, Dict, List, Optional, Tuple

logger = logging.getLogger(__name__)

_EXT = re.compile(r"\.(pdf|docx?|md|markdown|txt|pptx?|xlsx?|csv|html?)$", re.I)
_YEAR = re.compile(r"(?<!\d)(19|20)\d{2}(?!\d)")
_VERSION = re.compile(r"(?:^|[\s_\-(])v(?:ersion)?\s*\.?\s*(\d+(?:\.\d+)?)(?=$|[\s_\-)])", re.I)
_NOISE = re.compile(r"\b(final|draft|copy|latest|new|old|updated|revised|rev)\b|\(\d+\)", re.I)
_DATE = re.compile(r"(?<!\d)\d{4}[-_.]\d{1,2}([-_.]\d{1,2})?(?!\d)|(?<!\d)\d{1,2}[-_.]\d{1,2}[-_.]\d{2,4}(?!\d)")
MIN_STEM = 4
DEMOTE = 0.5  # a replaced passage keeps half its score: still found when asked for, never above the current one


def stem(filename: str) -> str:
    """The document's name without its edition: extension, years, dates, version numbers and "final"/"draft"."""
    s = _EXT.sub("", (filename or "").strip())
    s = _DATE.sub(" ", s)
    s = s.replace("_", " ")
    s = _VERSION.sub(" ", s)
    s = _YEAR.sub(" ", s)
    s = _NOISE.sub(" ", s)
    s = re.sub(r"[_\-.,()\[\]]+", " ", s.lower())
    return re.sub(r"\s+", " ", s).strip()


def edition(filename: str) -> Tuple[Optional[int], Optional[float]]:
    """(year, version) as the name says them; None where it doesn't."""
    name = _EXT.sub("", filename or "")
    dated = _DATE.search(name)
    years = [int(m.group(0)) for m in _YEAR.finditer(dated.group(0) if dated else name)]
    version = _VERSION.search(name)
    return (max(years) if years else None, float(version.group(1)) if version else None)


def newer(a: str, b: str) -> Optional[str]:
    """Which of two same-named files is the later edition ("a" or "b"), or None when the names can't tell."""
    (ya, va), (yb, vb) = edition(a), edition(b)
    if ya is not None and yb is not None and ya != yb:
        return "a" if ya > yb else "b"
    if va is not None and vb is not None and va != vb:
        return "a" if va > vb else "b"
    return None


def same_document(a: str, b: str) -> bool:
    sa, sb = stem(a), stem(b)
    return len(sa) >= MIN_STEM and sa == sb


def version_of(meta: Any) -> Dict[str, Any]:
    return dict((meta or {}).get("version") or {}) if isinstance(meta, dict) else {}


def replaced(meta: Any) -> Optional[str]:
    """The newer document's name when this one was replaced, else None."""
    v = version_of(meta)
    return (v.get("replaced_by_name") or "a newer version") if v.get("replaced_by") else None


def demote(score: float, meta: Any) -> float:
    return score * DEMOTE if replaced(meta) else score


def _with_version(meta: Any, change: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(meta or {}) if isinstance(meta, dict) else {}
    v = {**version_of(out), **change}
    out["version"] = {k: val for k, val in v.items() if val is not None}
    return out


async def mark_versions(db: Any, doc: Any) -> Dict[str, int]:
    """Compare a ready document with the same-named ones in its source: the later edition replaces the earlier; when
    the names can't tell, both wait for a person. A person's earlier answer is never overwritten."""
    from sqlalchemy import select

    from src.modules.knowledge.models import KnowledgeDocument

    counts = {"replaced": 0, "asked": 0}
    if len(stem(doc.filename)) < MIN_STEM:
        return counts
    others: List[Any] = (await db.execute(select(KnowledgeDocument).where(
        KnowledgeDocument.data_source_id == doc.data_source_id, KnowledgeDocument.id != doc.id,
        KnowledgeDocument.status == "ready"))).scalars().all()
    for other in others:
        if not same_document(doc.filename, other.filename):
            continue
        if version_of(doc.doc_metadata).get("how") == "person" or version_of(other.doc_metadata).get("how") == "person":
            continue
        which = newer(doc.filename, other.filename)
        if which is None:
            doc.doc_metadata = _with_version(doc.doc_metadata, {"ask_with": str(other.id)})
            counts["asked"] += 1
            continue
        new, old = (doc, other) if which == "a" else (other, doc)
        old.doc_metadata = _with_version(old.doc_metadata, {"replaced_by": str(new.id), "replaced_by_name": new.filename,
                                                            "how": "read", "ask_with": None})
        new.doc_metadata = _with_version(new.doc_metadata, {"replaced_by": None, "replaced_by_name": None, "ask_with": None})
        counts["replaced"] += 1
    return counts


async def mark_versions_safely(doc_id: str) -> None:
    try:
        from src.db.session import async_session
        from src.modules.knowledge.models import KnowledgeDocument

        async with async_session() as db:
            doc = await db.get(KnowledgeDocument, doc_id)
            if doc is None or doc.status != "ready":
                return
            await mark_versions(db, doc)
            await db.commit()
    except Exception:  # noqa: BLE001 - never in the way of ingestion
        logger.debug("versions not marked for %s", doc_id, exc_info=True)


async def choose(db: Any, keep_id: str, other_id: str) -> Dict[str, Any]:
    """A person's answer: ``keep_id`` stands, ``other_id`` is the older version. Final, never redone by names."""
    from src.modules.knowledge.models import KnowledgeDocument

    keep, other = await db.get(KnowledgeDocument, keep_id), await db.get(KnowledgeDocument, other_id)
    if keep is None or other is None or keep.data_source_id != other.data_source_id:
        raise ValueError("Both documents must be in the same source.")
    other.doc_metadata = _with_version(other.doc_metadata, {"replaced_by": str(keep.id), "replaced_by_name": keep.filename,
                                                            "how": "person", "ask_with": None})
    keep.doc_metadata = _with_version(keep.doc_metadata, {"replaced_by": None, "replaced_by_name": None,
                                                          "how": "person", "ask_with": None})
    await db.commit()
    return {"current": str(keep.id), "older": str(other.id)}


async def questions(db: Any, data_source_ids: List[str], limit: int = 20) -> List[Dict[str, Any]]:
    """Same-named documents nobody has ordered yet: which one stands? (the weekly review asks)."""
    from sqlalchemy import text

    if not data_source_ids:
        return []
    rows = (await db.execute(text("""
        SELECT a.id::text AS id, a.filename AS name, b.id::text AS other_id, b.filename AS other_name, a.data_source_id
        FROM knowledge_documents a JOIN knowledge_documents b ON b.id::text = a.metadata->'version'->>'ask_with'
        WHERE a.status = 'ready' AND b.status = 'ready' AND a.data_source_id = ANY(:ds)
          AND NOT (b.metadata->'version' ? 'replaced_by') AND NOT (a.metadata->'version' ? 'replaced_by')
        ORDER BY a.updated_at DESC LIMIT :n
    """), {"ds": list(data_source_ids), "n": limit})).mappings().all()
    seen, out = set(), []
    for r in rows:
        pair = frozenset((r["id"], r["other_id"]))
        if pair not in seen:
            seen.add(pair)
            out.append(dict(r))
    return out

"""One kind of business domain per organization.

The catalog files assets and glossary terms under a domain by name, master data entities belong to one by id, and
semantic models join one through their sources: all of them are the same `semantic_domains` rows, with the owner and
stewards who certify what the domain holds. A name is matched without regard to case, so "sales" files under Sales;
filing under a name the organization doesn't have yet creates that domain, and renaming a domain renames every
reference to it.

Catalog annotations, glossary terms and master entities are Enterprise tables: they are reached by table name here
(never imported), and an install without them simply has nothing to rename.
"""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional

from sqlalchemy import func, select, text

from src.modules.semantic_domains.models import SemanticDomain, SemanticDomainSource

NAME_LIMIT = 120
# Tables that file things under a domain by name: (table, column).
_BY_NAME = (("catalog_annotations", "domain"), ("glossary_terms", "domain"))


def _uuid(value: Any) -> Optional[uuid.UUID]:
    try:
        return uuid.UUID(str(value)) if value else None
    except ValueError:
        return None


def clean(name: Any) -> str:
    return " ".join(str(name or "").split())[:NAME_LIMIT]


def _in_org(organization_id: Any):
    org = _uuid(organization_id)
    return SemanticDomain.organization_id == org if org else SemanticDomain.organization_id.is_(None)


async def find(db, organization_id: Any, name: Any) -> Optional[SemanticDomain]:
    """The organization's domain with this name, whatever its case."""
    wanted = clean(name)
    if not wanted:
        return None
    return (
        await db.execute(select(SemanticDomain).where(
            _in_org(organization_id), func.lower(SemanticDomain.name) == wanted.lower()))
    ).scalars().first()


async def resolve(db, organization_id: Any, name: Any, user_id: Any) -> Optional[str]:
    """The domain's own name for `name`, made now when the organization has none by that name; None for no domain.

    Flushes a new domain; the caller commits with its own change."""
    wanted = clean(name)
    if not wanted:
        return None
    found = await find(db, organization_id, wanted)
    if found is not None:
        return found.name
    who = _uuid(user_id) or uuid.UUID(int=0)
    db.add(SemanticDomain(organization_id=_uuid(organization_id), name=wanted, owner_id=_uuid(user_id),
                          created_by=who))
    await db.flush()
    return wanted


async def _tables(db) -> List[tuple]:
    present = []
    for table, column in _BY_NAME:
        if (await db.execute(text("SELECT to_regclass(:t)"), {"t": table})).scalar() is not None:
            present.append((table, column))
    return present


async def rename_references(db, organization_id: Any, old: str, new: Optional[str]) -> None:
    """What was filed under `old` follows the domain to `new` (None: filed under no domain). The caller commits."""
    org = _uuid(organization_id)
    if not org or not old:
        return
    for table, column in await _tables(db):
        await db.execute(
            text(f"UPDATE {table} SET {column} = :new WHERE organization_id = :org AND lower({column}) = lower(:old)"),
            {"new": new, "org": org, "old": old},
        )


async def overview(db, organization_id: Any) -> List[Dict[str, Any]]:
    """Every domain with what it holds: filed assets, glossary terms, sources and master entities.

    Names still filed without a domain row (from before domains were one kind) are listed too, with no id."""
    org = _uuid(organization_id)
    domains = (await db.execute(select(SemanticDomain).where(_in_org(organization_id)).order_by(
        SemanticDomain.is_core.desc(), SemanticDomain.name))).scalars().all()
    counts: Dict[str, Dict[str, int]] = {}

    def bump(name: Optional[str], key: str, n: int = 1) -> None:
        if name:
            slot = counts.setdefault(name.lower(), {"assets": 0, "terms": 0, "sources": 0, "entities": 0, "_name": name})
            slot[key] += n

    if org:
        for table, column in await _tables(db):
            key = "assets" if table == "catalog_annotations" else "terms"
            rows = (await db.execute(text(
                f"SELECT {column}, count(*) FROM {table} WHERE organization_id = :org AND {column} IS NOT NULL "
                f"GROUP BY {column}"), {"org": org})).all()
            for name, n in rows:
                bump(name, key, int(n))
    by_id = {d.id: d for d in domains}
    if by_id:
        for domain_id, n in (await db.execute(select(SemanticDomainSource.domain_id, func.count()).where(
                SemanticDomainSource.domain_id.in_(list(by_id))).group_by(SemanticDomainSource.domain_id))).all():
            bump(by_id[domain_id].name, "sources", int(n))
        if (await db.execute(text("SELECT to_regclass('master_entities')"))).scalar() is not None:
            rows = (await db.execute(text(
                "SELECT domain_id, count(*) FROM master_entities WHERE domain_id = ANY(:ids) "
                "AND is_deleted IS NOT TRUE GROUP BY domain_id"), {"ids": list(by_id)})).all()
            for domain_id, n in rows:
                if domain_id in by_id:
                    bump(by_id[domain_id].name, "entities", int(n))
    out: List[Dict[str, Any]] = []
    for d in domains:
        c = counts.pop(d.name.lower(), {})
        out.append({"id": str(d.id), "name": d.name, "description": d.description, "is_core": bool(d.is_core),
                    "owner_id": str(d.owner_id) if d.owner_id else None, "steward_ids": list(d.steward_ids or []),
                    **{k: c.get(k, 0) for k in ("assets", "terms", "sources", "entities")}})
    for c in counts.values():
        out.append({"id": None, "name": c["_name"], "description": None, "is_core": False, "owner_id": None,
                    "steward_ids": [], **{k: c[k] for k in ("assets", "terms", "sources", "entities")}})
    return out

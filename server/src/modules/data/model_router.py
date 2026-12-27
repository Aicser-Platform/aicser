"""Data model relationship API — /data/data-sources/{id}/model/*"""

from __future__ import annotations

from typing import Any, List, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Body, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from src.db.session import get_async_session
from src.modules.authentication.deps.auth_bearer import JWTCookieBearer
from src.modules.data.models import DataSource
from src.modules.data.model_service import DataModelService
from src.modules.data.services.data_source_access_service import (
    DATA_SOURCE_PERMISSION_EDIT,
    DATA_SOURCE_PERMISSION_VIEW,
    DataSourceAccessService,
)

router = APIRouter()


def _user_id_from_payload(payload: dict) -> str:
    if not isinstance(payload, dict):
        return ""
    return str(payload.get("id") or payload.get("user_id") or payload.get("sub") or "")


async def _require_data_source_access(
    db: AsyncSession,
    data_source_id: str,
    current_user: dict,
    *,
    write: bool = False,
) -> DataSource:
    """Require grant-based access matching the main /data/sources endpoints."""
    user_id = _user_id_from_payload(current_user)
    if not user_id:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    data_source = await DataSourceAccessService.get_data_source(
        data_source_id,
        session=db,
    )
    if not data_source or data_source.is_active is not True:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Data source not found")

    permission = DATA_SOURCE_PERMISSION_EDIT if write else DATA_SOURCE_PERMISSION_VIEW
    allowed = await DataSourceAccessService.can_access(
        user_id,
        data_source_id,
        permission,
        project_id=str(data_source.project_id) if data_source.project_id else None,
        session=db,
    )
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to access this data source",
        )
    return data_source


class RelationshipCreateRequest(BaseModel):
    from_table: str
    from_column: str
    to_table: str
    to_column: str
    join_type: str = Field(default="LEFT")
    cardinality: Optional[str] = Field(default="one_to_many")
    cross_filter_direction: Optional[str] = Field(default="single")
    is_active: Optional[bool] = Field(default=True)
    assume_integrity: Optional[bool] = Field(default=False)
    to_data_source_id: Optional[str] = Field(default=None)


class AutoDetectRequest(BaseModel):
    """When set, runs detection on every listed source plus cross-source joins (host = path id)."""

    source_ids: Optional[List[str]] = Field(default=None)
    # Suggest only: return the joins not modelled yet without saving any, for people to review and approve.
    dry_run: bool = False


class RelationshipUpdateRequest(BaseModel):
    cardinality: Optional[str] = None
    cross_filter_direction: Optional[str] = None
    is_active: Optional[bool] = None
    assume_integrity: Optional[bool] = None
    join_type: Optional[str] = None


@router.get("/relationships")
async def list_relationships(
    data_source_id: str,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    svc = DataModelService(db)
    await _require_data_source_access(db, data_source_id, current_user)
    return {"relationships": await svc.list_relationships(data_source_id)}


@router.post("/relationships", status_code=201)
async def create_relationship(
    data_source_id: str,
    body: RelationshipCreateRequest,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    svc = DataModelService(db)
    await _require_data_source_access(db, data_source_id, current_user, write=True)
    if body.to_data_source_id and body.to_data_source_id != data_source_id:
        await _require_data_source_access(db, body.to_data_source_id, current_user)
    rel = await svc.create_relationship(data_source_id, body.model_dump())
    check = await _join_check(data_source_id, body, current_user)
    return {**rel, **({"check": check} if check else {})}


class RelationshipCheckRequest(BaseModel):
    from_table: str
    from_column: str
    to_table: str
    to_column: str
    to_data_source_id: Optional[str] = Field(default=None)


async def _join_check(data_source_id: str, body: Any, current_user: dict) -> Optional[dict]:
    """Match rate, repeats and naming of a join in one source (a join across sources is checked by name only)."""
    from src.modules.data.services.governed_sql import caller_from_token, load_source_for
    from src.modules.data.services.join_check import check_join, names_agree, warnings_for

    if body.to_data_source_id and body.to_data_source_id != data_source_id:
        check = {"from": f"{body.from_table}.{body.from_column}", "to": f"{body.to_table}.{body.to_column}",
                 "names_agree": names_agree(body.from_table, body.from_column, body.to_table, body.to_column)}
        return {**check, "warnings": warnings_for(check)}
    try:
        caller = caller_from_token(current_user)
        source = await load_source_for(caller, data_source_id)
    except HTTPException:
        return None
    return await check_join(caller, source, body.from_table, body.from_column, body.to_table, body.to_column)


@router.post("/relationships/check")
async def check_relationship(
    data_source_id: str,
    body: RelationshipCheckRequest,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """Before saving: how many keys match, whether the target repeats, and whether the names agree."""
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    await _require_data_source_access(db, data_source_id, current_user)
    return await _join_check(data_source_id, body, current_user) or {"warnings": []}


@router.put("/relationships/{relationship_id}")
async def update_relationship(
    data_source_id: str,
    relationship_id: UUID,
    body: RelationshipUpdateRequest,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    svc = DataModelService(db)
    await _require_data_source_access(db, data_source_id, current_user, write=True)
    updated = await svc.update_relationship(
        data_source_id, relationship_id, body.model_dump(exclude_none=True)
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Relationship not found")
    return updated


@router.delete("/relationships/{relationship_id}", status_code=204)
async def delete_relationship(
    data_source_id: str,
    relationship_id: UUID,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    svc = DataModelService(db)
    await _require_data_source_access(db, data_source_id, current_user, write=True)
    deleted = await svc.delete_relationship(data_source_id, relationship_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Relationship not found")


@router.post("/auto-detect")
async def auto_detect_relationships(
    data_source_id: str,
    body: AutoDetectRequest = Body(default_factory=AutoDetectRequest),
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    svc = DataModelService(db)
    await _require_data_source_access(db, data_source_id, current_user, write=not body.dry_run)
    if body.dry_run:
        peers = [p for p in (body.source_ids or []) if p != data_source_id]
        for peer_id in peers:
            await _require_data_source_access(db, peer_id, current_user)
        suggestions = await svc.suggest(data_source_id, peers)
        return {"suggestions": suggestions, "count": len(suggestions)}
    if body.source_ids:
        for peer_id in body.source_ids:
            if peer_id != data_source_id:
                await _require_data_source_access(db, peer_id, current_user, write=True)
        result = await svc.auto_detect_project(data_source_id, body.source_ids)
        return {
            "relationships": result["relationships"],
            "count": len(result["relationships"]),
            "total_added": result.get("total_added", 0),
            "counts_by_source": result.get("counts", {}),
        }
    relationships = await svc.auto_detect(data_source_id)
    return {"relationships": relationships, "count": len(relationships)}


# ── Calculated Fields ────────────────────────────────────────────────────────
# Stored in semantic_metrics with source='calculated'. CE-only, no plan gate.
# The expression is a raw SQL snippet (e.g. "revenue - cost") that editors
# insert verbatim; aggregation is up to the user's query.

class CalcFieldCreateRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=120, description="Alias used in queries")
    expression: str = Field(..., min_length=1, description="SQL expression, e.g. revenue - cost")
    description: str = Field(default="", max_length=512)
    category: str = Field(default="calculated")


@router.get("/calc-fields")
async def list_calc_fields(
    data_source_id: str,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """List all calculated fields for this data source."""
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    await _require_data_source_access(db, data_source_id, current_user)
    from sqlalchemy import text as sa_text
    try:
        result = await db.execute(
            sa_text(
                "SELECT id, name, expression, description, category, certified, created_at "
                "FROM semantic_metrics "
                "WHERE data_source_id = :ds AND source = 'calculated' AND is_active = true "
                "ORDER BY name"
            ),
            {"ds": data_source_id},
        )
        rows = [dict(zip(result.keys(), r)) for r in result.fetchall()]
        return {"calc_fields": rows}
    except Exception as exc:
        # Table may not exist in CE without EE migration — return empty gracefully
        return {"calc_fields": [], "note": str(exc)}


@router.post("/calc-fields", status_code=201)
async def create_calc_field(
    data_source_id: str,
    body: CalcFieldCreateRequest,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """Create a calculated field (stored in semantic_metrics with source=calculated)."""
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    await _require_data_source_access(db, data_source_id, current_user, write=True)
    import uuid as _uuid
    from sqlalchemy import text as sa_text

    # Strip common aggregation wrappers so users can write either "revenue - cost"
    # or "SUM(revenue) - SUM(cost)"; both are valid as expression snippets.
    name = body.name.strip()
    expression = body.expression.strip()
    if not name or not expression:
        raise HTTPException(status_code=422, detail="name and expression are required")

    # SECURITY: this expression is stored and interpolated into every future
    # query against this calculated field -- a persistent SQL injection
    # surface, not a one-off one, if left unvalidated.
    from src.shared.sql_expression_validator import InvalidSQLExpressionError, validate_sql_expression

    try:
        expression = validate_sql_expression(expression, label="Calculated field expression")
    except InvalidSQLExpressionError as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    field_id = str(_uuid.uuid5(_uuid.NAMESPACE_DNS, f"{data_source_id}:{name}"))
    try:
        await db.execute(
            sa_text(
                "INSERT INTO semantic_metrics "
                "(id, data_source_id, name, expression, description, category, source, certified, is_active) "
                "VALUES (:id, :ds, :name, :expr, :desc, :cat, 'calculated', false, true) "
                "ON CONFLICT (id) DO UPDATE SET expression=EXCLUDED.expression, description=EXCLUDED.description, "
                "category=EXCLUDED.category, updated_at=now()"
            ),
            {
                "id": field_id,
                "ds": data_source_id,
                "name": name,
                "expr": expression,
                "desc": body.description,
                "cat": body.category,
            },
        )
        await db.commit()
    except Exception as exc:
        await db.rollback()
        raise HTTPException(status_code=500, detail=f"Could not save calculated field: {exc}")
    return {"id": field_id, "name": name, "expression": expression, "data_source_id": data_source_id}


@router.delete("/calc-fields/{field_id}", status_code=204)
async def delete_calc_field(
    data_source_id: str,
    field_id: str,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """Soft-delete a calculated field."""
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    await _require_data_source_access(db, data_source_id, current_user, write=True)
    from sqlalchemy import text as sa_text
    await db.execute(
        sa_text(
            "UPDATE semantic_metrics SET is_active = false, updated_at = now() "
            "WHERE id = :id AND data_source_id = :ds AND source = 'calculated'"
        ),
        {"id": field_id, "ds": data_source_id},
    )
    await db.commit()


@router.get("/context")
async def get_model_context(
    data_source_id: str,
    project_id: Optional[str] = None,
    db: AsyncSession = Depends(get_async_session),
    current_user: dict = Depends(JWTCookieBearer()),
):
    """Unified semantic context: relationships + metrics + dimensions."""
    if not current_user:
        raise HTTPException(status_code=401, detail="Authentication required")
    svc = DataModelService(db)
    await _require_data_source_access(db, data_source_id, current_user)
    from src.modules.data.services.semantic_context_service import get_unified_semantic_context

    ctx = await get_unified_semantic_context(db, data_source_id, project_id)
    ctx["relationships"] = await svc.list_relationships(data_source_id)
    return ctx

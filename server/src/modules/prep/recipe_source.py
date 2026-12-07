"""Reading a Prepare recipe's output as if it were a table: ``recipe:<id>``. Segments and Models use it, so
anything prepared (joins across connections, calculations, history) can be segmented, trained on and scored,
always from the recipe's published steps, with no saved copy in between."""

from __future__ import annotations

import uuid
from typing import Any, Dict, List, Optional

import pandas as pd
from sqlalchemy import select

from src.db.session import async_session
from src.modules.data.services.governed_sql import Caller

PREFIX = "recipe:"


class RecipeError(ValueError):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


def recipe_id_of(table: Optional[str]) -> Optional[str]:
    return table[len(PREFIX):] if table and table.startswith(PREFIX) else None


async def _recipe(caller: Caller, recipe_id: str):
    from src.modules.prep.models import PrepRecipe

    try:
        key = uuid.UUID(str(recipe_id))
    except ValueError:
        raise RecipeError("That recipe isn't there.", 404)
    async with async_session() as db:
        r = (await db.execute(select(PrepRecipe).where(PrepRecipe.id == key, PrepRecipe.is_deleted.is_not(True)))).scalar_one_or_none()
        if not r or (caller.organization_id and r.organization_id and str(r.organization_id) != str(caller.organization_id)) \
                or (caller.project_id and r.project_id and str(r.project_id) != str(caller.project_id)):
            raise RecipeError("That recipe isn't there.", 404)
        from src.modules.prep import service as P

        steps = await P.published_steps(db, r)
        return r, steps


async def output_of(caller: Caller, table: Optional[str]) -> Dict[str, Any]:
    """What the recipe says about its output (e.g. the table to score with, a snapshot date column)."""
    rid = recipe_id_of(table)
    if not rid:
        return {}
    try:
        r, _ = await _recipe(caller, rid)
    except RecipeError:
        return {}
    return dict(getattr(r, "output", None) or {})


async def recipes_on(caller: Caller, data_source_id: str) -> List[Dict[str, Any]]:
    """The project's published recipes that read this connection: segmentable like tables."""
    from src.modules.prep.models import PrepRecipe

    if not caller.project_id:
        return []
    async with async_session() as db:
        rows = (await db.execute(select(PrepRecipe).where(
            PrepRecipe.data_source_id == data_source_id, PrepRecipe.project_id == uuid.UUID(str(caller.project_id)),
            PrepRecipe.version > 0, PrepRecipe.is_deleted.is_not(True)).order_by(PrepRecipe.updated_at.desc()).limit(50))).scalars().all()
    return [{"name": f"{PREFIX}{r.id}", "label": r.name, "recipe": True} for r in rows]


async def frame(caller: Caller, data_source_id: str, table: str) -> pd.DataFrame:
    """The recipe's output over the whole table (governed, as the person), as a frame."""
    from fastapi import HTTPException

    from src.modules.prep import service as P

    r, steps = await _recipe(caller, recipe_id_of(table) or "")
    if str(r.data_source_id) != str(data_source_id):
        raise RecipeError("That recipe reads another connection.")
    if steps is None:
        raise RecipeError("Publish the recipe in Prepare first; segments use its published version.")
    try:
        _, _, out, _ = await P.run_full(caller, r.data_source_id, r.source_table, steps)
    except HTTPException as exc:
        raise RecipeError(str(exc.detail)) from exc
    return out.to_pandas()


async def name_of(caller: Caller, table: str) -> str:
    try:
        r, _ = await _recipe(caller, recipe_id_of(table) or "")
        return r.name
    except RecipeError:
        return table


async def create_published(caller: Caller, data_source_id: str, table: str, name: str, description: str,
                           steps: List[Dict[str, Any]], note: str, output: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    """Write a recipe other features made for someone (Segments, Models) and publish it as version 1, so it
    can be read right away and opened, changed and republished in Prepare like any other."""
    from src.modules.data.services.governed_sql import load_source_for
    from src.modules.prep import service as P
    from src.modules.prep.engine.steps import parse_step
    from src.modules.prep.models import PrepRecipe, PrepRecipeVersion

    if not caller.project_id:
        raise RecipeError("Choose a project first.")
    for s in steps:
        parse_step(s)
    source = await load_source_for(caller, data_source_id)
    async with async_session() as db:
        org = caller.organization_id or await P.organization_of(db, caller.project_id, source)
        r = PrepRecipe(name=name[:200], description=description, user_id=uuid.UUID(str(caller.user_id)),
                       organization_id=uuid.UUID(str(org)) if org else None, project_id=uuid.UUID(str(caller.project_id)),
                       data_source_id=data_source_id, source_table=P.resolve_table(source, table), steps=steps,
                       output={"mode": "view", **(output or {})}, status="published", version=1)
        db.add(r)
        await db.flush()
        db.add(PrepRecipeVersion(recipe_id=r.id, version=1, steps=steps, source_table=r.source_table, note=note,
                                 author_id=uuid.UUID(str(caller.user_id))))
        await db.commit()
        rid = str(r.id)
    return {"table": f"{PREFIX}{rid}", "recipe_id": rid, "label": name[:200]}

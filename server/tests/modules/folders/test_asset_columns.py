"""Every asset the Drive can file has the columns PUT /api/folders/file reads and writes."""

import pytest
from sqlalchemy import text

from src.db.session import async_session
from src.modules.folders.router import _ASSETS
from src.modules.workspace.sources import SOURCES


@pytest.mark.asyncio
async def test_every_fileable_asset_has_its_columns():
    async with async_session() as db:
        await _check(db)


async def _check(db_session):
    for kind, spec in _ASSETS.items():
        rows = (await db_session.execute(
            text("SELECT column_name FROM information_schema.columns WHERE table_name = :t"), {"t": spec["table"]}
        )).scalars().all()
        if not rows:
            continue  # an Enterprise table this edition's database doesn't have
        cols = set(rows)
        needed = {"id", "project_id", spec["owner"], spec.get("column", "folder_id")} | ({spec["stamp"]} if spec.get("stamp") else set())
        assert needed <= cols, f"{kind}: {spec['table']} lacks {needed - cols}"


def test_every_drive_kind_that_files_is_known_to_folders():
    for s in SOURCES:
        if s.folder_type:
            assert s.folder_type in _ASSETS, s.type

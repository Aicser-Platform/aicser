"""A picture or video in an answer is loaded by its plain link: no project, no organization header."""

import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from src.modules.files import router as R

ORG, PROJECT, ME = uuid.uuid4(), uuid.uuid4(), str(uuid.uuid4())


def _file(**over):
    return SimpleNamespace(
        **{
            "id": uuid.uuid4(),
            "organization_id": ORG,
            "project_id": PROJECT,
            "is_deleted": False,
            "storage_key": "k",
            "name": "film.mp4",
            "mime": "video/mp4",
            "doc_type": None,
            "user_id": uuid.uuid4(),
            "detail": {},
            **over,
        }
    )


@pytest.fixture
def asked(monkeypatch):
    seen = []

    async def require(user_id, perm, *, organization_id=None, project_id=None):
        seen.append((user_id, perm, organization_id, project_id))
        if organization_id not in (None, str(ORG)):
            raise HTTPException(status_code=403)

    monkeypatch.setattr(R, "require_permission", require)
    from src.modules.data.services import upload_datasource_storage_service as U

    monkeypatch.setattr(U.UploadDatasourceStorageService, "__init__", lambda self: None)
    monkeypatch.setattr(
        U.UploadDatasourceStorageService,
        "get_file",
        AsyncMock(return_value=b"0123456789"),
    )
    return seen


async def _get(f, project_id=None, rng=None, token=None):
    db = SimpleNamespace(get=AsyncMock(return_value=f))
    request = SimpleNamespace(headers={"range": rng} if rng else {})
    return await R.download_file(
        str(uuid.uuid4()),
        request,
        project_id=project_id,
        inline=True,
        current_token=token or {"id": ME},
        db=db,
    )


@pytest.mark.asyncio
async def test_a_video_in_a_project_plays_from_its_plain_link(asked):
    whole = await _get(_file())
    assert (
        whole.status_code == 200
        and whole.media_type == "video/mp4"
        and "inline" in whole.headers["content-disposition"]
    )
    assert asked == [
        (ME, "query:execute", str(ORG), str(PROJECT))
    ]  # checked where the file lives
    part = await _get(_file(), rng="bytes=2-4")
    assert part.status_code == 206 and part.body == b"234"
    # Signed in to another organization of theirs: still by the file's own.
    assert (
        await _get(_file(), token={"id": ME, "organization_id": str(uuid.uuid4())})
    ).status_code == 200


@pytest.mark.asyncio
async def test_other_peoples_deleted_and_wrong_project_files_stay_hidden(asked):
    for f, project in (
        (_file(organization_id=uuid.uuid4()), None),
        (_file(is_deleted=True), None),
        (None, None),
        (_file(), str(uuid.uuid4())),
    ):
        with pytest.raises(HTTPException) as no:
            await _get(f, project)
        assert no.value.status_code == 404


@pytest.mark.asyncio
async def test_a_plain_link_does_not_open_someone_elses_sensitive_document(
    asked, monkeypatch
):
    async def viewer(user_id, perm, *, organization_id=None, project_id=None):
        asked.append((user_id, perm, organization_id, project_id))
        if perm == "data:edit":
            raise HTTPException(status_code=403)

    monkeypatch.setattr(R, "require_permission", viewer)
    sensitive = next(iter(R.pipeline.SENSITIVE_TYPES))
    with pytest.raises(HTTPException) as refused:
        await _get(_file(doc_type=sensitive))
    assert refused.value.status_code == 403
    # asked in the file's own organization and project, not whichever is open
    assert asked[-1] == (ME, "data:edit", str(ORG), str(PROJECT))
    mine = await _get(_file(doc_type=sensitive, user_id=ME))
    assert mine.status_code == 200

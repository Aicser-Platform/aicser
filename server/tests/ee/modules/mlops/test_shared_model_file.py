"""A model trained on one server loads on another: the file comes back from the shared store."""
import asyncio
import hashlib
import uuid
from types import SimpleNamespace

import pytest

from src.modules.mlops import service, training


class _Store:
    blobs: dict = {}

    async def store_file(self, data, project_id, name, mime, source_id, organization_id=None, user_id=None):
        key = f"k/{name}"
        self.blobs[key] = data
        return key

    async def get_file(self, key, project_id):
        return self.blobs[key]


@pytest.fixture
def store(monkeypatch, tmp_path):
    monkeypatch.setenv("ML_MODEL_DIR", str(tmp_path / "models"))
    import src.modules.data.services.upload_datasource_storage_service as mod
    monkeypatch.setattr(mod, "UploadDatasourceStorageService", _Store)
    _Store.blobs = {}
    service._cache.clear()
    return tmp_path


def _version(path, digest, stored):
    return SimpleNamespace(id=uuid.uuid4(), artifact_path=path, artifact_sha256=digest,
                           profile={"artifact_store": stored} if stored else {})


def test_missing_file_comes_back_from_the_shared_store(store):
    folder = store / "models" / "org" / "m1"
    folder.mkdir(parents=True)
    path = folder / "v1.joblib"
    path.write_bytes(b"model-bytes")
    digest = hashlib.sha256(b"model-bytes").hexdigest()
    stored = asyncio.run(service.keep_artifact(str(path), "org", "p1", "m1", 1))
    assert stored == {"key": "k/model-v1.joblib", "project_id": "p1"}
    path.unlink()  # another server: the disk doesn't have it
    asyncio.run(service.ensure_artifact(_version(str(path), digest, stored)))
    assert path.read_bytes() == b"model-bytes"


def test_without_a_shared_copy_the_plain_error_stays(store):
    path = store / "models" / "org" / "m2" / "v1.joblib"
    with pytest.raises(training.TrainingError, match="missing"):
        asyncio.run(service.load_version(_version(str(path), "x", None)))


def test_a_path_outside_the_model_folder_is_never_written(store):
    outside = store / "elsewhere.joblib"
    _Store.blobs["k"] = b"x"
    asyncio.run(service.ensure_artifact(_version(str(outside), "x", {"key": "k"})))
    assert not outside.exists()

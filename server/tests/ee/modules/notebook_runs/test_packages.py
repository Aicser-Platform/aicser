"""Notebook packages: Pyodide's own are allowed; extras are pure-Python wheels an admin approves,
verified by checksum, kept by Aicser, and served only to their organisation."""

import hashlib
import json

import pytest

from ee.modules.notebook_runs import packages as P

WHEEL = b"PK\x03\x04 fake wheel bytes"
LOCK = {"packages": {"networkx": {"name": "networkx", "file_name": "networkx-3.4-py3-none-any.whl",
                                  "sha256": hashlib.sha256(b"nx").hexdigest(), "imports": ["networkx"]}}}


@pytest.fixture
def env(monkeypatch, tmp_path):
    store: dict = {}
    monkeypatch.setattr(P, "store_dir", lambda: str(tmp_path))

    class Repo:
        async def get_setting(self, key):
            return type("Row", (), {"value": store[key]})() if key in store else None

        async def set_setting(self, key, value, **kw):
            store[key] = value

    import src.core.system_settings.repository as R

    monkeypatch.setattr(R, "SystemSettingRepository", Repo)
    calls = []

    async def fetch(url):
        calls.append(url)
        if url.endswith("pyodide-lock.json"):
            return json.dumps(LOCK).encode()
        if "/pypi/rapidfuzz/" in url:
            return json.dumps({"info": {"license_expression": "MIT", "requires_dist": ["six>=1.0", "pytest; extra == 'test'"]},
                               "urls": [{"packagetype": "bdist_wheel", "filename": "rapidfuzz-3.9.6-py3-none-any.whl",
                                         "url": "https://files/rapidfuzz.whl", "digests": {"sha256": hashlib.sha256(WHEEL).hexdigest()}}]}).encode()
        if "/pypi/numpyish/" in url:
            return json.dumps({"info": {}, "urls": [{"packagetype": "bdist_wheel", "filename": "numpyish-1.0-cp311-cp311-manylinux.whl",
                                                     "url": "x", "digests": {"sha256": "0"}}]}).encode()
        if url == "https://files/rapidfuzz.whl":
            return WHEEL
        if url.endswith("networkx-3.4-py3-none-any.whl"):
            return b"nx"
        raise AssertionError(url)

    monkeypatch.setattr(P, "_fetch", fetch)
    return calls


@pytest.mark.asyncio
async def test_an_approved_wheel_is_verified_kept_and_served_to_its_organisation_only(env):
    out = await P.add_package("org1", "rapidfuzz==3.9.6", "u1")
    assert out["license"] == "MIT" and out["missing_dependencies"] == ["six>=1.0"]
    assert (await P.policy("org1"))["extra"][0]["file"] == "rapidfuzz-3.9.6-py3-none-any.whl"
    assert await P.wheel("org1", "rapidfuzz-3.9.6-py3-none-any.whl") == WHEEL
    with pytest.raises(P.PackageError, match="isn't approved"):
        await P.wheel("org2", "rapidfuzz-3.9.6-py3-none-any.whl")
    assert await P.remove_package("org1", "RapidFuzz", "u1") and not (await P.policy("org1"))["extra"]


@pytest.mark.asyncio
async def test_compiled_or_bundled_packages_are_explained_not_added(env):
    with pytest.raises(P.PackageError, match="no pure-Python wheel"):
        await P.add_package("org1", "numpyish==1.0", "u1")
    with pytest.raises(P.PackageError, match="comes with Pyodide"):
        await P.add_package("org1", "networkx==3.4", "u1")
    with pytest.raises(P.PackageError, match="name==version"):
        await P.add_package("org1", "rapidfuzz", "u1")


@pytest.mark.asyncio
async def test_pyodide_files_are_checked_against_the_lock_and_kept(env):
    assert await P.pyodide_file("networkx-3.4-py3-none-any.whl") == b"nx"
    before = len(env)
    assert await P.pyodide_file("networkx-3.4-py3-none-any.whl") == b"nx"
    assert len(env) == before  # served from what was kept, not downloaded again
    with pytest.raises(P.PackageError):
        await P.pyodide_file("evil-1.0-py3-none-any.whl")

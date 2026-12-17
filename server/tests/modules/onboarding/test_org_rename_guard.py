"""Onboarding's "Where do you work?" names the organization only for its owner, never for a member who joined it."""
import uuid
from types import SimpleNamespace

import pytest

from src.modules.onboarding.service import OnboardingService


class _Result:
    def __init__(self, row):
        self._row = row

    def fetchone(self):
        return self._row


class _FakeDb:
    def __init__(self, row):
        self.row = row
        self.statements: list[str] = []

    async def execute(self, statement, params=None):
        sql = str(statement)
        self.statements.append(sql)
        return _Result(self.row if "FROM   user_roles" in sql else None)


@pytest.fixture(autouse=True)
def _not_self_host(monkeypatch):
    monkeypatch.setattr("src.core.deployment_mode.is_self_host_deployment", lambda: False)


@pytest.mark.asyncio
async def test_member_answer_never_renames_the_organization():
    org = uuid.uuid4()
    db = _FakeDb(SimpleNamespace(organization_id=org, is_owner=False))
    out = await OnboardingService(db).provision_default_organization(str(uuid.uuid4()), "Somewhere else")
    assert out["organization_id"] == org
    assert not any("UPDATE organizations" in s for s in db.statements)


@pytest.mark.asyncio
async def test_owner_answer_names_the_organization():
    org = uuid.uuid4()
    db = _FakeDb(SimpleNamespace(organization_id=org, is_owner=True))
    await OnboardingService(db).provision_default_organization(str(uuid.uuid4()), "Acme")
    assert any("UPDATE organizations" in s for s in db.statements)

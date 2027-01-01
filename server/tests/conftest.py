import os
import sys

# Ensure the repository's server package root is importable when running tests from repo root
# Insert packages/chat2chart/server so that `import app...` resolves correctly
tests_dir = os.path.dirname(__file__)
server_root = os.path.abspath(os.path.join(tests_dir, '..', '..'))
if server_root not in sys.path:
    sys.path.insert(0, server_root)

# Indicate tests are running so runtime DDL helpers skip creating tables
os.environ.setdefault('PYTEST_CURRENT_TEST', '1')
# Allow dev bypasses/unverified JWT claims in tests
os.environ.setdefault('ALLOW_UNVERIFIED_JWT_IN_DEV', 'true')
os.environ.setdefault('ALLOW_DEV_AUTH_BYPASS', 'true')
os.environ.setdefault('ENVIRONMENT', 'development')
os.environ.setdefault('LEAKED_PASSWORD_CHECK', 'off')  # no calls to the public leak service from tests; the built-in list still applies
# Tests never write generated files (exports, model files) into the real, shared storage —
# inside the app container that is the uploads volume other people's downloads live on.
import tempfile as _tempfile

os.environ['AISER_ARTIFACTS_DIR'] = _tempfile.mkdtemp(prefix='aicser-test-artifacts-')
os.environ['ML_MODEL_DIR'] = _tempfile.mkdtemp(prefix='aicser-test-models-')
os.environ['DBT_PROJECTS_ROOT'] = _tempfile.mkdtemp(prefix='aicser-test-dbt-')
# A developer's .env may pick another sign-in provider; the suite tests the built-in one
# unless a test chooses otherwise.
os.environ.setdefault('AUTH_PROVIDER', 'local')

import pytest  # noqa: E402


@pytest.fixture(autouse=True)
async def _connections_end_with_their_test():
    """Each async test has its own event loop, and a pooled connection can't be used from another one."""
    yield
    session = sys.modules.get("src.db.session")
    engine = getattr(session, "async_engine", None)
    pool = getattr(engine, "pool", None)
    if hasattr(pool, "checkedin") and isinstance(n := pool.checkedin(), int) and n:
        await engine.dispose()

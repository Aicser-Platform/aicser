"""Secrets and environment fail closed (core/runtime_env.py)."""

import os
import subprocess
import sys

import pytest

from src.core import runtime_env as R

GOOD = "a1" * 32


@pytest.mark.parametrize("value", ["", "production", "prod", "staging", "qa", "Developement", "live"])
def test_anything_but_an_explicit_development_name_is_production(monkeypatch, value):
    from src.core.production import is_production

    monkeypatch.setenv("ENVIRONMENT", value)
    assert is_production()
    monkeypatch.delenv("ENVIRONMENT")
    assert is_production()
    monkeypatch.setenv("ENVIRONMENT", " Development ")
    assert not is_production()


@pytest.mark.parametrize("value", ["", "change-me-local-secret", "9e25a2588fcee7d21ea15fb1a63d5135", "short",
                                   "dev-jwt-secret-CHANGE-IN-PRODUCTION", "your-secret-key-your-secret-key-12345"])
def test_missing_published_or_short_secrets_stop_the_start(monkeypatch, value):
    monkeypatch.setenv("ENVIRONMENT", "production")
    monkeypatch.setenv("SECRET_KEY", value)
    with pytest.raises(ValueError, match="SECRET_KEY"):
        R.signing_secret("SECRET_KEY", "dev")
    monkeypatch.setenv("SECRET_KEY", GOOD)
    assert R.signing_secret("SECRET_KEY", "dev") == GOOD
    monkeypatch.setenv("ENVIRONMENT", "development")
    monkeypatch.delenv("SECRET_KEY")
    assert R.signing_secret("SECRET_KEY", "dev") == "dev"


def _settings(**env):
    code = "from src.core.config import settings; print(repr(settings.JWT_SECRET), settings.DEBUG, settings.ENVIRONMENT)"
    base = {k: v for k, v in os.environ.items() if k not in ("ENVIRONMENT", "DEBUG", "SECRET_KEY", "JWT_SECRET", "JWT_SECRET_KEY")}
    # A developer's own .env would fill in what the test leaves out on purpose.
    return subprocess.run([sys.executable, "-c", code], env={**base, "AISER_NO_DOTENV": "1", **env}, capture_output=True, text=True,
                          cwd=os.path.dirname(os.path.dirname(os.path.dirname(__file__))))


def test_the_loaded_settings_never_hold_a_published_secret():
    """Through the real Settings class: pydantic reads env vars over computed defaults."""
    ok = {"SECRET_KEY": GOOD, "JWT_SECRET_KEY": GOOD}
    refused = _settings(**ok, JWT_SECRET="change-me-local-jwt-secret")
    assert refused.returncode == 0 and refused.stdout.startswith("''"), refused.stderr
    assert "False production" in refused.stdout
    assert GOOD in _settings(**ok, JWT_SECRET=GOOD).stdout
    for bad in ({**ok, "SECRET_KEY": "change-me-local-secret"}, {"SECRET_KEY": GOOD}, {**ok, "JWT_SECRET_KEY": "x"}):
        assert _settings(**bad).returncode != 0

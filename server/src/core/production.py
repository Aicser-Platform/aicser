"""Production environment helpers for security gating."""
import os

from src.core.runtime_env import environment, is_development


def get_environment() -> str:
    """Current deployment environment (reads the live env var for testability)."""
    return environment()


def is_production() -> bool:
    """Anything that isn't an explicit development environment (runtime_env.DEV_ENVIRONMENTS)."""
    return not is_development()


def require_encryption_key_in_production() -> None:
    """Fail fast when storing credentials without encryption in production."""
    if not is_production():
        return
    key = (os.getenv("ENCRYPTION_KEY") or "").strip()
    if not key:
        raise RuntimeError(
            "ENCRYPTION_KEY is required in production. "
            'Generate: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"'
        )

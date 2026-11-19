import asyncio

import pytest


def _dispose_async_engine_pool() -> None:
    """Pooled asyncpg connections belong to the event loop that opened them; each test gets a fresh
    loop, so drop the pool around every test (same as tests/core/licensing/conftest.py)."""
    from src.db.session import async_engine

    try:
        asyncio.run(async_engine.dispose())
    except RuntimeError:
        loop = asyncio.new_event_loop()
        try:
            loop.run_until_complete(async_engine.dispose())
        finally:
            loop.close()


@pytest.fixture(autouse=True)
def _reset_async_engine_pool_between_tests():
    _dispose_async_engine_pool()
    yield
    _dispose_async_engine_pool()

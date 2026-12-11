"""One way to open DuckDB, so every engine (warehouse, federation, Prepare, pipelines, files) behaves the same.

DuckDB 2.0 notes that apply here:
* ``x -> x + 1`` lambdas are off by default (``lambda x: x + 1`` is the new form). SQL written by the AI and by
  people still uses the old form, so it stays accepted (``lambda_syntax``) until DuckDB 2.1 drops the setting.
* Extensions download from extensions.duckdb.org on first use. ``DUCKDB_EXTENSION_REPOSITORY`` points them at an
  internal mirror instead (air-gapped and regulated installs; also keeps a network outage from breaking queries).
* A file written by 2.0 can't be read by 1.x. Every Aicser container runs the same image, so they upgrade together.
"""

from __future__ import annotations

import logging
import os
from typing import Any

import duckdb

logger = logging.getLogger(__name__)

# Settings applied to every connection: (statement, why). A failing one is logged, never fatal.
_COMPAT = (
    ("SET lambda_syntax = 'enable_single_arrow'", "accept x -> … lambdas"),
)


def prepare(con: Any) -> Any:
    """Apply Aicser's DuckDB settings to a connection (also one opened elsewhere). Returns it."""
    for statement, why in _COMPAT:
        try:
            con.execute(statement)
        except Exception as exc:  # noqa: BLE001 - an older or newer DuckDB without the setting
            logger.debug("DuckDB setting skipped (%s): %s", why, exc)
    mirror = (os.getenv("DUCKDB_EXTENSION_REPOSITORY") or "").strip()
    if mirror:
        try:
            con.execute("SET custom_extension_repository = ?", [mirror])
        except Exception as exc:  # noqa: BLE001
            logger.warning("DuckDB extension mirror not set: %s", exc)
    return con


def connect(database: str = ":memory:", *args: Any, **kwargs: Any) -> Any:
    """``duckdb.connect`` with Aicser's settings."""
    return prepare(duckdb.connect(database, *args, **kwargs))


def to_arrow(result: Any) -> Any:
    """A query result (connection after ``execute`` or a relation) as a ``pyarrow.Table``.

    DuckDB 2.0 dropped ``.arrow()`` and ``.fetch_arrow_table()`` on connections (``to_arrow_table()`` replaces
    them); 1.x has only the old names. Readers are read to the end.
    """
    for name in ("to_arrow_table", "fetch_arrow_table", "arrow"):
        method = getattr(result, name, None)
        if method is not None:
            table = method()
            return table.read_all() if hasattr(table, "read_all") else table
    raise TypeError(f"{type(result).__name__} has no Arrow output")
